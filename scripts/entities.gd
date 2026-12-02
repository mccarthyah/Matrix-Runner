extends Node3D
## Procedural gameplay entities. Patterns always leave a solvable route.

enum Kind { BARRIER, BEAM, WALL, SHARD, MAGNET, BOOST, GAP, PLATFORM }

var kind: Kind = Kind.BARRIER
var lane := 1
var section_length := 0.0
var section_height := 0.0
var active := false
var passed := false
var spin := 0.0
var visual: Node3D
var glow_mat: StandardMaterial3D
var danger_mat: StandardMaterial3D
var dark_mat: StandardMaterial3D
var shard_mat: StandardMaterial3D
var shard_ring_mat: StandardMaterial3D
var magnet_mat: StandardMaterial3D
var boost_mat: StandardMaterial3D
var void_mat: StandardMaterial3D
var platform_mat: StandardMaterial3D

func _ready() -> void:
	visible = false
	visual = Node3D.new()
	add_child(visual)
	glow_mat = _material(Color("39ff8e"), Color("13ff70"), 2.5)
	danger_mat = _material(Color("b4ff38"), Color("72ff16"), 2.5)
	dark_mat = _material(Color("03140c"), Color("002d15"), 0.4)
	# Restrained mint emission adds a halo without white-out on overlapping arcs.
	shard_mat = _material(Color("70c39b"), Color("2c9b67"), 0.45)
	shard_ring_mat = _material(Color("4dcc89"), Color("36d88f"), 1.0)
	magnet_mat = _material(Color("78e7ff"), Color("32cfff"), 2.8)
	boost_mat = _material(Color("ffd166"), Color("ff9f38"), 2.8)
	void_mat = _material(Color.BLACK, Color.BLACK, 0.0)
	void_mat.metallic = 0.0
	void_mat.roughness = 1.0
	platform_mat = _material(Color("071a14"), Color("002714"), 0.35)

func _material(color: Color, emission: Color, energy: float) -> StandardMaterial3D:
	var m := StandardMaterial3D.new()
	m.albedo_color = color
	m.emission_enabled = true
	m.emission = emission
	m.emission_energy_multiplier = energy
	m.metallic = 0.35
	m.roughness = 0.35
	return m

func configure(new_kind: Kind, new_lane: int, z: float, height: float = 1.15, length: float = 0.0) -> void:
	kind = new_kind
	lane = new_lane
	section_height = height
	section_length = length if length > 0.0 else (5.4 if kind == Kind.GAP else 4.5)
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
		Kind.MAGNET, Kind.BOOST:
			_build_powerup(height)
		Kind.GAP:
			_build_gap()
		Kind.PLATFORM:
			_build_platform()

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

func _build_gap() -> void:
	# Recessed opaque geometry occludes the recycled floor over real no-support zones.
	_box(Vector3(0, -1.2, 0), Vector3(2.5, 2.5, section_length), void_mat)
	for x in [-1.19, 1.19]:
		_box(Vector3(x, -0.65, 0), Vector3(0.035, 1.35, section_length), dark_mat)
		for z in [-section_length * 0.32, 0.0, section_length * 0.32]:
			_box(Vector3(x, -0.65, z), Vector3(0.025, 1.25, 0.025), glow_mat)
	for z in [-section_length * 0.5, section_length * 0.5]:
		_box(Vector3(0, 0.065, z), Vector3(2.48, 0.055, 0.09), boost_mat)
	var label := Label3D.new()
	label.text = "↑  JUMP"
	label.font = load("res://assets/fonts/DejaVuSansMono-Bold.ttf")
	label.font_size = 42
	label.pixel_size = 0.009
	label.modulate = Color("ffbd59")
	label.outline_size = 0
	label.position = Vector3(0, 0.28, section_length * 0.5 + 0.42)
	visual.add_child(label)

func _build_platform() -> void:
	var height := section_height
	_box(Vector3(0, height - 0.14, 0), Vector3(2.35, 0.28, section_length), platform_mat)
	_box(Vector3(0, height - 0.36, 0), Vector3(2.15, 0.16, maxf(0.2, section_length - 0.15)), dark_mat)
	_box(Vector3(0, height + 0.012, 0), Vector3(0.035, 0.022, section_length), glow_mat)
	for x in [-1.15, 1.15]:
		_box(Vector3(x, height + 0.015, 0), Vector3(0.045, 0.035, section_length), boost_mat)
		for z in [-section_length * 0.43, section_length * 0.43]:
			_box(Vector3(x, height - 0.35, z), Vector3(0.1, 0.7, 0.1), dark_mat)
	for z in [-section_length * 0.5, section_length * 0.5]:
		_box(Vector3(0, height + 0.025, z), Vector3(2.35, 0.045, 0.075), glow_mat)
	var label := Label3D.new()
	label.text = "↑  LAND"
	label.font = load("res://assets/fonts/DejaVuSansMono-Bold.ttf")
	label.font_size = 38
	label.pixel_size = 0.009
	label.modulate = Color("74ffad")
	label.outline_size = 0
	label.position = Vector3(0, height + 0.22, section_length * 0.5 - 0.35)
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
	ring_instance.material_override = shard_ring_mat
	ring_instance.rotation.x = PI * 0.5
	visual.add_child(ring_instance)

func _build_powerup(height: float) -> void:
	position.y = height
	var power_mat := magnet_mat if kind == Kind.MAGNET else boost_mat
	var ring := TorusMesh.new()
	ring.inner_radius = 0.49
	ring.outer_radius = 0.53
	ring.rings = 32
	ring.ring_segments = 8
	var ring_instance := MeshInstance3D.new()
	ring_instance.mesh = ring
	ring_instance.material_override = power_mat
	ring_instance.rotation.x = PI * 0.5
	visual.add_child(ring_instance)
	if kind == Kind.MAGNET:
		# Open cyan horseshoe inside the rotating data field.
		_box(Vector3(-0.23, 0, 0), Vector3(0.13, 0.52, 0.14), power_mat)
		_box(Vector3(0.23, 0, 0), Vector3(0.13, 0.52, 0.14), power_mat)
		_box(Vector3(0, -0.22, 0), Vector3(0.52, 0.13, 0.14), power_mat)
		_box(Vector3(-0.23, 0.25, 0), Vector3(0.18, 0.1, 0.19), shard_mat)
		_box(Vector3(0.23, 0.25, 0), Vector3(0.18, 0.1, 0.19), shard_mat)
	else:
		var core := PrismMesh.new()
		core.size = Vector3(0.46, 0.8, 0.46)
		var core_instance := MeshInstance3D.new()
		core_instance.mesh = core
		core_instance.material_override = power_mat
		visual.add_child(core_instance)
		var icon := Label3D.new()
		icon.text = "»"
		icon.font = load("res://assets/fonts/DejaVuSansMono-Bold.ttf")
		icon.font_size = 68
		icon.pixel_size = 0.009
		icon.modulate = Color("fff0b5")
		icon.outline_size = 0
		icon.billboard = BaseMaterial3D.BILLBOARD_ENABLED
		visual.add_child(icon)
	var label := Label3D.new()
	label.text = "MAGNET" if kind == Kind.MAGNET else "BOOST"
	label.font = load("res://assets/fonts/DejaVuSansMono-Bold.ttf")
	label.font_size = 34
	label.pixel_size = 0.008
	label.modulate = Color("78e7ff") if kind == Kind.MAGNET else Color("ffd166")
	label.outline_size = 0
	label.billboard = BaseMaterial3D.BILLBOARD_ENABLED
	label.position = Vector3(0, 0.86, 0.03)
	visual.add_child(label)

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
	elif kind == Kind.MAGNET or kind == Kind.BOOST:
		visual.rotation.y = spin * 1.4
		visual.rotation.z = sin(spin * 2.0) * 0.12
		visual.position.y = sin(spin * 3.0) * 0.12
	if position.z > 13.0:
		deactivate()

func deactivate() -> void:
	active = false
	visible = false
