extends Node3D
## Procedural gameplay entities. Patterns always leave a solvable route.

enum Kind { BARRIER, BEAM, WALL, SHARD }

var kind: Kind = Kind.BARRIER
var lane := 1
var active := false
var passed := false
var spin := 0.0
var visual: Node3D
var glow_mat: StandardMaterial3D
var danger_mat: StandardMaterial3D
var dark_mat: StandardMaterial3D
var shard_mat: StandardMaterial3D

func _ready() -> void:
	visible = false
	visual = Node3D.new()
	add_child(visual)
	glow_mat = _material(Color("39ff8e"), Color("13ff70"), 2.5)
	danger_mat = _material(Color("b4ff38"), Color("72ff16"), 2.5)
	dark_mat = _material(Color("03140c"), Color("002d15"), 0.4)
	shard_mat = _material(Color("d4fff0"), Color("36ffac"), 3.0)

func _material(color: Color, emission: Color, energy: float) -> StandardMaterial3D:
	var m := StandardMaterial3D.new()
	m.albedo_color = color
	m.emission_enabled = true
	m.emission = emission
	m.emission_energy_multiplier = energy
	m.metallic = 0.35
	m.roughness = 0.35
	return m

func configure(new_kind: Kind, new_lane: int, z: float, height: float = 1.15) -> void:
	kind = new_kind
	lane = new_lane
	position = Vector3([-2.8, 0.0, 2.8][lane], 0, z)
	active = true
	passed = false
	visible = true
	for child in visual.get_children():
		child.queue_free()
	match kind:
		Kind.BARRIER:
			_build_barrier()
		Kind.BEAM:
			_build_beam()
		Kind.WALL:
			_build_wall()
		Kind.SHARD:
			_build_shard(height)

func _build_barrier() -> void:
	# Low data firewall: jump it.
	_box(Vector3(0, 0.5, 0), Vector3(2.15, 0.9, 0.52), dark_mat)
	for x in [-1.03, 1.03]:
		_box(Vector3(x, 0.52, 0), Vector3(0.07, 1.05, 0.58), glow_mat)
	for y in [0.12, 0.48, 0.9]:
		_box(Vector3(0, y, 0.29), Vector3(2.12, 0.055, 0.04), glow_mat)
	# Holographic upward arrows.
	for x in [-0.55, 0.0, 0.55]:
		var arrow := Label3D.new()
		arrow.text = "↑"
		arrow.font = load("res://assets/fonts/DejaVuSansMono.ttf")
		arrow.font_size = 48
		arrow.pixel_size = 0.012
		arrow.modulate = Color("74ffad")
		arrow.outline_size = 0
		arrow.position = Vector3(x, 0.51, 0.33)
		visual.add_child(arrow)

func _build_beam() -> void:
	# Elevated trace beam: slide under it.
	for x in [-1.04, 1.04]:
		_box(Vector3(x, 1.3, 0), Vector3(0.13, 2.6, 0.2), dark_mat)
		_box(Vector3(x, 1.3, 0.12), Vector3(0.04, 2.6, 0.04), glow_mat)
	_box(Vector3(0, 1.55, 0), Vector3(2.18, 0.55, 0.48), danger_mat)
	_box(Vector3(0, 1.93, 0), Vector3(2.25, 0.06, 0.56), glow_mat)
	var label := Label3D.new()
	label.text = "TRACE"
	label.font = load("res://assets/fonts/DejaVuSansMono-Bold.ttf")
	label.font_size = 42
	label.pixel_size = 0.009
	label.modulate = Color("071408")
	label.outline_size = 0
	label.position = Vector3(0, 1.56, 0.26)
	visual.add_child(label)

func _build_wall() -> void:
	# Full-height firewall: change lanes.
	_box(Vector3(0, 1.5, 0), Vector3(2.2, 3.0, 0.65), dark_mat)
	for x in [-1.06, 1.06]:
		_box(Vector3(x, 1.5, 0.35), Vector3(0.055, 3.0, 0.04), glow_mat)
	for y in [0.1, 0.65, 1.2, 1.75, 2.3, 2.9]:
		_box(Vector3(0, y, 0.35), Vector3(2.16, 0.035, 0.04), glow_mat)
	for x in [-0.65, 0.0, 0.65]:
		_box(Vector3(x, 1.5, 0.35), Vector3(0.025, 2.8, 0.04), glow_mat)
	var label := Label3D.new()
	label.text = "ACCESS\nDENIED"
	label.font = load("res://assets/fonts/DejaVuSansMono-Bold.ttf")
	label.font_size = 40
	label.pixel_size = 0.009
	label.modulate = Color("76ffad")
	label.outline_size = 0
	label.position = Vector3(0, 1.6, 0.38)
	visual.add_child(label)

func _build_shard(height: float) -> void:
	position.y = height
	var mesh := PrismMesh.new()
	mesh.size = Vector3(0.42, 0.72, 0.42)
	var crystal := MeshInstance3D.new()
	crystal.mesh = mesh
	crystal.material_override = shard_mat
	crystal.rotation.z = PI
	visual.add_child(crystal)
	var ring := TorusMesh.new()
	ring.inner_radius = 0.35
	ring.outer_radius = 0.39
	ring.rings = 24
	ring.ring_segments = 8
	var ring_instance := MeshInstance3D.new()
	ring_instance.mesh = ring
	ring_instance.material_override = glow_mat
	ring_instance.rotation.x = PI * 0.5
	visual.add_child(ring_instance)

func _box(pos: Vector3, size: Vector3, material: Material) -> MeshInstance3D:
	var mesh := BoxMesh.new()
	mesh.size = size
	var instance := MeshInstance3D.new()
	instance.mesh = mesh
	instance.material_override = material
	instance.position = pos
	visual.add_child(instance)
	return instance

func advance(distance: float, delta: float) -> void:
	if not active:
		return
	position.z += distance
	spin += delta
	if kind == Kind.SHARD:
		visual.rotation.y = spin * 2.4
		visual.position.y = sin(spin * 4.0) * 0.16
	elif kind == Kind.BEAM:
		visual.scale.y = 1.0 + sin(spin * 15.0) * 0.01
	if position.z > 13.0:
		deactivate()

func deactivate() -> void:
	active = false
	visible = false
