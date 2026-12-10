extends Node3D
## Procedural gameplay entities. Patterns always leave a solvable route.

const SIGN_HDR_GAIN := 1.35
const SHARD_HALO_OPACITY := 0.75
# Jump-pad launch arrow: a chevron standing on the ramp whose peak points up.
const LAUNCH_ARROW_SWEEP := PI * 0.25
const LAUNCH_ARROW_THICKNESS := 0.05
const LAUNCH_ARROW_Y := 0.34
const LAUNCH_ARROW_SIZE := 0.72
# Near-camera bloom control, matching the world's fade in
# world_environment.gd but shifted for gameplay: an entity keeps full
# glow while it approaches and while the player interacts with it,
# then fades once past the player (z > NEAR_GLOW_START_Z; the player
# runs at z=4, the camera plane is z=12.5) so it does not bloom into
# the lens on its way out.
const NEAR_GLOW_START_Z := 6.0
const NEAR_GLOW_CAMERA_Z := 12.5
const NEAR_GLOW_FLOOR := 0.3

enum Kind { BARRIER, BEAM, WALL, SHARD, MAGNET, BOOST, RAMP, PLATFORM, TURN, JUMP_PAD, RUNWAY }

var kind: Kind = Kind.BARRIER
var lane := 1
var section_length := 0.0
var section_height := 0.0
var section_start_height := 0.0
var turn_direction := ""
var selected_turn := 0
var turn_barrier: Node3D
var branch_length := 0.0
var branch_count := 0
var forward_blocked := false
var active := false
var passed := false
var spin := 0.0
var visual: Node3D
var glow_mat: StandardMaterial3D
var terrain_glow_mat: StandardMaterial3D
var danger_mat: StandardMaterial3D
var dark_mat: StandardMaterial3D
var shard_mat: StandardMaterial3D
var shard_ring_mat: StandardMaterial3D
var magnet_mat: StandardMaterial3D
var boost_mat: StandardMaterial3D
var jump_mat: StandardMaterial3D
var platform_mat: StandardMaterial3D
var glow_materials: Array[StandardMaterial3D] = []
var last_glow_scale := 1.0

func _ready() -> void:
	visible = false
	visual = Node3D.new()
	add_child(visual)
	glow_mat = _material(Color("43a5ff"), Color("187dff"), 2.5)
	terrain_glow_mat = _material(Color("478dca"), Color("245a9b"), 0.65)
	danger_mat = _material(Color("b48cff"), Color("b48cff"), 1.8)
	dark_mat = _material(Color("030814"), Color("001538"), 0.4)
	# Shaded ice-blue facets and a bright white halo ring preserve
	# pickup clarity; halo-class rings carry extra emission energy
	# so they bloom as halos, not flat circles.
	shard_mat = _material(Color("9cc9e8"), Color("347ebd"), 0.6)
	shard_ring_mat = _material(Color(0.957, 0.973, 1.0, SHARD_HALO_OPACITY), Color("f4f8ff"), 2.0)
	shard_ring_mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	magnet_mat = _material(Color("78e7ff"), Color("32cfff"), 3.4)
	boost_mat = _material(Color("ffd166"), Color("ff9f38"), 3.4)
	jump_mat = _material(Color("8fffc1"), Color("67ffac"), 1.35)
	platform_mat = _material(Color("070d1c"), Color("001338"), 0.35)
	platform_mat.cull_mode = BaseMaterial3D.CULL_DISABLED
	glow_materials = [glow_mat, terrain_glow_mat, danger_mat, dark_mat, shard_mat, shard_ring_mat, magnet_mat, boost_mat, jump_mat, platform_mat]
	for mat in glow_materials:
		mat.set_meta("base_energy", mat.emission_energy_multiplier)

func _material(color: Color, emission: Color, energy: float) -> StandardMaterial3D:
	var m := StandardMaterial3D.new()
	m.albedo_color = color
	m.emission_enabled = true
	m.emission = emission
	m.emission_energy_multiplier = energy
	m.metallic = 0.35
	m.roughness = 0.35
	return m

func _sign_color(color: Color) -> Color:
	# A modest HDR lift lets unshaded lettering bloom without bleaching its tint.
	return Color(color.r * SIGN_HDR_GAIN, color.g * SIGN_HDR_GAIN, color.b * SIGN_HDR_GAIN, color.a)

func configure(new_kind: Kind, new_lane: int, z: float, height: float = 1.15, length: float = 0.0, start_height: float = 0.0, new_turn_direction: String = "") -> void:
	kind = new_kind
	lane = new_lane
	section_height = height
	section_start_height = start_height
	turn_direction = new_turn_direction
	selected_turn = 0
	section_length = length if length > 0.0 else (6.0 if kind == Kind.RAMP else 4.5)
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
		Kind.RAMP:
			_build_ramp()
		Kind.PLATFORM:
			_build_platform()
		Kind.TURN:
			_build_turn()
		Kind.JUMP_PAD:
			_build_jump_pad()
		Kind.RUNWAY:
			_build_runway()

func _build_barrier() -> void:
	# Low data firewall: jump it.
	_box(Vector3(0, 0.5, 0), Vector3(2.15, 0.9, 0.52), dark_mat)
	for x in [-1.03, 1.03]:
		_box(Vector3(x, 0.52, 0), Vector3(0.07, 1.05, 0.58), danger_mat)
	for y in [0.12, 0.48, 0.9]:
		_box(Vector3(0, y, 0.29), Vector3(2.12, 0.055, 0.04), danger_mat)
	# Holographic upward arrows.
	for x in [-0.55, 0.0, 0.55]:
		var arrow := Label3D.new()
		arrow.text = "↑"
		arrow.font = load("res://assets/fonts/DejaVuSansMono.ttf")
		arrow.font_size = 48
		arrow.pixel_size = 0.012
		arrow.modulate = _sign_color(Color("d7c5ff"))
		arrow.outline_size = 0
		arrow.position = Vector3(x, 0.51, 0.33)
		visual.add_child(arrow)

func _build_beam() -> void:
	# Elevated trace beam: slide under it.
	for x in [-1.04, 1.04]:
		_box(Vector3(x, 1.3, 0), Vector3(0.13, 2.6, 0.2), dark_mat)
		_box(Vector3(x, 1.3, 0.12), Vector3(0.04, 2.6, 0.04), danger_mat)
	_box(Vector3(0, 1.55, 0), Vector3(2.18, 0.55, 0.48), danger_mat)
	_box(Vector3(0, 1.93, 0), Vector3(2.25, 0.06, 0.56), danger_mat)
	var label := Label3D.new()
	label.text = "TRACE"
	label.font = load("res://assets/fonts/DejaVuSansMono-Bold.ttf")
	label.font_size = 42
	label.pixel_size = 0.009
	label.modulate = _sign_color(Color("0b071a"))
	label.outline_size = 0
	label.position = Vector3(0, 1.56, 0.26)
	visual.add_child(label)

func _build_wall() -> void:
	# Full-height firewall: change lanes.
	_box(Vector3(0, 1.5, 0), Vector3(2.2, 3.0, 0.65), dark_mat)
	for x in [-1.06, 1.06]:
		_box(Vector3(x, 1.5, 0.35), Vector3(0.055, 3.0, 0.04), danger_mat)
	for y in [0.1, 0.65, 1.2, 1.75, 2.3, 2.9]:
		_box(Vector3(0, y, 0.35), Vector3(2.16, 0.035, 0.04), danger_mat)
	for x in [-0.65, 0.0, 0.65]:
		_box(Vector3(x, 1.5, 0.35), Vector3(0.025, 2.8, 0.04), danger_mat)
	var label := Label3D.new()
	label.text = "ACCESS\nDENIED"
	label.font = load("res://assets/fonts/DejaVuSansMono-Bold.ttf")
	label.font_size = 40
	label.pixel_size = 0.009
	label.modulate = _sign_color(Color("d7c5ff"))
	label.outline_size = 0
	label.position = Vector3(0, 1.6, 0.38)
	visual.add_child(label)

func _build_ramp() -> void:
	var near := section_length * 0.5
	var far := -near
	var points := [
		Vector3(-1.175, section_start_height, near), Vector3(1.175, section_start_height, near),
		Vector3(-1.175, section_height, far), Vector3(1.175, section_height, far),
		Vector3(-1.175, -0.08, near), Vector3(1.175, -0.08, near),
		Vector3(-1.175, -0.08, far), Vector3(1.175, -0.08, far),
	]
	var faces := [
		0, 2, 1, 1, 2, 3, 4, 5, 6, 5, 7, 6,
		0, 1, 4, 1, 5, 4, 2, 6, 3, 3, 6, 7,
		0, 4, 2, 2, 4, 6, 1, 3, 5, 3, 7, 5,
	]
	var surface := SurfaceTool.new()
	surface.begin(Mesh.PRIMITIVE_TRIANGLES)
	for index in faces:
		surface.add_vertex(points[index])
	surface.generate_normals()
	var wedge := MeshInstance3D.new()
	wedge.mesh = surface.commit()
	wedge.material_override = platform_mat
	visual.add_child(wedge)
	var slope := atan2(section_height - section_start_height, section_length)
	var surface_length := Vector2(section_length, section_height - section_start_height).length()
	var centre_height := (section_start_height + section_height) * 0.5
	for x in [-1.15, 1.15, 0.0]:
		var edge := _box(Vector3(x, centre_height + 0.025, 0), Vector3(0.04, 0.03, surface_length), terrain_glow_mat)
		edge.rotation.x = slope
	var label := Label3D.new()
	label.text = "↑  UP" if section_height > section_start_height else "↓  DOWN"
	label.font = load("res://assets/fonts/DejaVuSansMono-Bold.ttf")
	label.font_size = 38
	label.pixel_size = 0.009
	label.modulate = _sign_color(Color("8bcaff"))
	label.outline_size = 0
	label.position = Vector3(0, section_start_height + 0.22, section_length * 0.5 - 0.35)
	visual.add_child(label)

func _side_detail(top: float, length: float) -> void:
	# Lit stripes and ribs on the flanks, so a tall section's side
	# reads as detailed structure rather than a bare black wall.
	for side_x in [-1.19, 1.19]:
		var levels: Array = [0.5] if top < 1.5 else [0.35, 0.68]
		for fraction in levels:
			_box(Vector3(side_x, top * float(fraction), 0), Vector3(0.045, 0.06, length * 0.96), terrain_glow_mat)
		var d := -length * 0.5 + 1.5
		while d < length * 0.5 - 0.5:
			_box(Vector3(side_x, top * 0.5, d), Vector3(0.045, top * 0.78, 0.09), terrain_glow_mat)
			d += 3.0

func _build_platform() -> void:
	var height := section_height
	# Solid raised causeway connected by ramps; never a floating island.
	_box(Vector3(0, (height - 0.08) * 0.5, 0), Vector3(2.35, height + 0.08, section_length), platform_mat)
	_side_detail(height, section_length)
	_box(Vector3(0, height + 0.012, 0), Vector3(0.035, 0.022, section_length), terrain_glow_mat)
	for x in [-1.15, 1.15]:
		_box(Vector3(x, height + 0.015, 0), Vector3(0.045, 0.035, section_length), terrain_glow_mat)
	for z in [-section_length * 0.5, section_length * 0.5]:
		_box(Vector3(0, height + 0.025, z), Vector3(2.35, 0.045, 0.075), terrain_glow_mat)
	var label := Label3D.new()
	label.text = "↑  DATA"
	label.font = load("res://assets/fonts/DejaVuSansMono-Bold.ttf")
	label.font_size = 38
	label.pixel_size = 0.009
	label.modulate = _sign_color(Color("8bcaff"))
	label.outline_size = 0
	label.position = Vector3(0, height + 0.22, section_length * 0.5 - 0.35)
	visual.add_child(label)

func _build_jump_pad() -> void:
	_box(Vector3(0, 0.035, 0), Vector3(2.35, 0.07, section_length), platform_mat)
	for x in [-1.14, 1.14]:
		_box(Vector3(x, 0.09, 0), Vector3(0.055, 0.055, section_length), jump_mat)
	# Up-pointing chevrons on the launch ramp. Lying flat they read as an arrow
	# pointing back at the runner, so each pair stands up and sweeps to a peak.
	for z in [-0.9, 0.0, 0.9]:
		for side in [-1, 1]:
			var arrow := _box(Vector3(side * 0.26, LAUNCH_ARROW_Y, z), Vector3(LAUNCH_ARROW_SIZE, LAUNCH_ARROW_THICKNESS, LAUNCH_ARROW_THICKNESS), jump_mat)
			arrow.rotation.z = -side * LAUNCH_ARROW_SWEEP
	_turn_label("LAUNCH", Vector3(0, 0.2, section_length * 0.5 - 0.16), Color("8fffc1"))

func _build_runway() -> void:
	# A tall firewall whose broad illuminated top is a real running surface.
	_box(Vector3(0, (section_height - 0.08) * 0.5, 0), Vector3(2.35, section_height + 0.08, section_length), dark_mat)
	_side_detail(section_height, section_length)
	var near := section_length * 0.5 + 0.015
	for x in [-1.08, -0.54, 0.0, 0.54, 1.08]:
		_box(Vector3(x, section_height * 0.5, near), Vector3(0.035, section_height, 0.04), danger_mat)
	var y := 0.35
	while y < section_height:
		_box(Vector3(0, y, near), Vector3(2.25, 0.035, 0.04), danger_mat)
		y += 0.7
	for x in [-1.15, 0.0, 1.15]:
		_box(Vector3(x, section_height + 0.02, 0), Vector3(0.045, 0.035, section_length), jump_mat if x == 0.0 else terrain_glow_mat)
	for x in [-1.15, 1.15]:
		_box(Vector3(x, section_height + 0.09, 0), Vector3(0.06, 0.16, section_length), platform_mat)
	_turn_label("HIGH\nBARRIER", Vector3(0, section_height * 0.52, near + 0.035), Color("d7c5ff"))
	_turn_label("RUNWAY  →", Vector3(0, section_height + 0.42, section_length * 0.5 - 0.7), Color("8fffc1"))

func _build_turn() -> void:
	# The straight road ends here; fixed side corridors are the only routes onward.
	branch_length = 72.0
	forward_blocked = true
	_box(Vector3(0, -0.27, 7), Vector3(25, 0.5, 24), platform_mat)
	# Preselected turns commit at this amber centre-lane strip, not at impact.
	_turn_box(visual, Vector3(0, 0.035, 4.65), Vector3(2.35, 0.04, 0.16), boost_mat)
	turn_barrier = Node3D.new()
	turn_barrier.name = "ClosedForwardPath"
	visual.add_child(turn_barrier)
	_turn_box(turn_barrier, Vector3(0, 1.05, -4.65), Vector3(9.6, 2.1, 0.35), dark_mat)
	for x in [-4.65, 0.0, 4.65]:
		_turn_box(turn_barrier, Vector3(x, 1.1, -4.42), Vector3(0.07, 2.2, 0.07), boost_mat)
	for y in [0.15, 2.1]:
		_turn_box(turn_barrier, Vector3(0, y, -4.42), Vector3(9.6, 0.07, 0.07), boost_mat)
	for side in [-1, 1]:
		var open: bool = turn_direction == "both" or (turn_direction == "left" and side < 0) or (turn_direction == "right" and side > 0)
		if open:
			branch_count += 1
			var centre: float = side * (branch_length * 0.5 + 4.0)
			_box(Vector3(centre, -0.27, 0), Vector3(branch_length, 0.5, 9.6), platform_mat)
			for z in [-4.75, -1.4, 1.4, 4.75]:
				_box(Vector3(centre, 0.02, z), Vector3(branch_length, 0.035, 0.055), glow_mat if absf(z) > 4.0 else terrain_glow_mat)
			for d in range(8, int(branch_length) + 1, 8):
				_box(Vector3(side * d, 0.012, 0), Vector3(0.035, 0.02, 9.6), terrain_glow_mat)
				for z in [-2.8, 0.0, 2.8]:
					_box(Vector3(side * (d - 3), 0.025, z), Vector3(1.15, 0.025, 0.2), terrain_glow_mat)
				for z in [-5.12, 5.12]:
					_box(Vector3(side * d, 0.25, z), Vector3(0.12, 0.5, 0.12), glow_mat)
		else:
			_box(Vector3(side * 5.2, 0.7, 0), Vector3(0.3, 1.4, 9.6), dark_mat)
		# No words on the barrier: an open side gets one big arrow in the
		# barrier's own amber glow, pointing down its corridor. A closed
		# side stays blank - the dark panel and missing corridor say it.
		if open:
			_turn_arrow(side)

## One chunky arrow (shaft + chevron head) built from the same amber
## glow boxes as the barrier frame, centred on its half of the panel
## and pointing toward the open corridor.
func _turn_arrow(side: int) -> void:
	var arrow := Node3D.new()
	arrow.position = Vector3(side * 2.65, 1.18, -4.40)
	if side < 0:
		arrow.rotation.y = PI
	turn_barrier.add_child(arrow)
	_turn_box(arrow, Vector3(-0.25, 0, 0), Vector3(1.9, 0.3, 0.09), boost_mat)
	for head_sign in [-1.0, 1.0]:
		var head := MeshInstance3D.new()
		var head_mesh := BoxMesh.new()
		head_mesh.size = Vector3(1.05, 0.3, 0.09)
		head.mesh = head_mesh
		head.material_override = boost_mat
		head.position = Vector3(0.75, head_sign * 0.32, 0)
		head.rotation.z = -head_sign * deg_to_rad(40.0)
		arrow.add_child(head)

func _turn_box(parent: Node3D, pos: Vector3, size: Vector3, material: Material) -> void:
	var mesh := BoxMesh.new()
	mesh.size = size
	var instance := MeshInstance3D.new()
	instance.mesh = mesh
	instance.material_override = material
	instance.position = pos
	parent.add_child(instance)

func _turn_label(text: String, pos: Vector3, color: Color, parent: Node3D = null) -> void:
	var label := Label3D.new()
	label.text = text
	label.font = load("res://assets/fonts/DejaVuSansMono-Bold.ttf")
	label.font_size = 38
	label.pixel_size = 0.009
	label.modulate = _sign_color(color)
	label.outline_size = 0
	label.position = pos
	(parent if parent != null else visual).add_child(label)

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
	label.modulate = _sign_color(Color("78e7ff") if kind == Kind.MAGNET else Color("ffd166"))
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
	var glow_scale := lerpf(NEAR_GLOW_FLOOR, 1.0, clampf((NEAR_GLOW_CAMERA_Z - position.z) / (NEAR_GLOW_CAMERA_Z - NEAR_GLOW_START_Z), 0.0, 1.0))
	# Approaching entities keep full emission. Only update the renderer when
	# the scale changes, including restoration after an entity is reused.
	if glow_scale != last_glow_scale:
		last_glow_scale = glow_scale
		for mat in glow_materials:
			mat.emission_energy_multiplier = float(mat.get_meta("base_energy")) * glow_scale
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
	# Despawn only once the TRAILING edge has passed the camera.
	# Using the centre made long sections (a 30-unit runway) vanish
	# while the player was still running on their front half.
	if position.z - section_length * 0.5 > 13.0:
		deactivate()

func deactivate() -> void:
	active = false
	visible = false
