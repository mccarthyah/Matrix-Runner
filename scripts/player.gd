extends Node3D
## Lane movement and a lightweight articulated runner made from primitives.

signal landed
signal jumped
signal slid

const LANE_X := [-2.8, 0.0, 2.8]
const GRAVITY := 30.0
const JUMP_VELOCITY := 11.5
const SLIDE_DURATION := 0.78

var lane := 1
var vertical_velocity := 0.0
var slide_time := 0.0
var run_time := 0.0
var enabled := false
var invulnerable := false

var visual: Node3D
var torso: MeshInstance3D
var head: MeshInstance3D
var left_arm: Node3D
var right_arm: Node3D
var left_leg: Node3D
var right_leg: Node3D
var shadow: MeshInstance3D
var trail: GPUParticles3D
var mat_body: StandardMaterial3D
var mat_glow: StandardMaterial3D
var mat_visor: StandardMaterial3D

func _ready() -> void:
	_build_materials()
	_build_runner()
	position = Vector3(0, 0, 4.0)

func _build_materials() -> void:
	mat_body = StandardMaterial3D.new()
	mat_body.albedo_color = Color("071a13")
	mat_body.metallic = 0.65
	mat_body.roughness = 0.32
	mat_glow = StandardMaterial3D.new()
	mat_glow.albedo_color = Color("36ff8b")
	mat_glow.emission_enabled = true
	mat_glow.emission = Color("16ff72")
	mat_glow.emission_energy_multiplier = 2.0
	mat_glow.roughness = 0.4
	mat_visor = StandardMaterial3D.new()
	mat_visor.albedo_color = Color("d1ffe2")
	mat_visor.emission_enabled = true
	mat_visor.emission = Color("5aff9d")
	mat_visor.emission_energy_multiplier = 3.0

func _build_runner() -> void:
	visual = Node3D.new()
	add_child(visual)
	# Long coat torso and bright circuit seams.
	torso = _box(visual, Vector3(0, 1.55, 0), Vector3(0.85, 1.05, 0.46), mat_body)
	_box(visual, Vector3(0, 1.57, 0.245), Vector3(0.07, 0.82, 0.025), mat_glow)
	_box(visual, Vector3(0, 2.02, 0.25), Vector3(0.7, 0.045, 0.025), mat_glow)
	_box(visual, Vector3(0, 1.02, 0.04), Vector3(0.68, 0.12, 0.39), mat_glow)
	# Split coat tails.
	_box(visual, Vector3(-0.23, 0.84, 0.1), Vector3(0.3, 0.65, 0.34), mat_body).rotation_degrees.x = -10
	_box(visual, Vector3(0.23, 0.84, 0.1), Vector3(0.3, 0.65, 0.34), mat_body).rotation_degrees.x = -10
	head = _box(visual, Vector3(0, 2.38, -0.01), Vector3(0.52, 0.52, 0.5), mat_body)
	_box(visual, Vector3(0, 2.39, -0.275), Vector3(0.48, 0.12, 0.025), mat_visor)
	_box(visual, Vector3(0, 2.7, 0), Vector3(0.38, 0.055, 0.36), mat_glow)
	left_arm = _limb(visual, Vector3(-0.58, 1.96, 0), false)
	right_arm = _limb(visual, Vector3(0.58, 1.96, 0), false)
	left_leg = _limb(visual, Vector3(-0.24, 0.96, 0), true)
	right_leg = _limb(visual, Vector3(0.24, 0.96, 0), true)
	# Ground projection.
	var disc := CylinderMesh.new()
	disc.top_radius = 0.7
	disc.bottom_radius = 0.7
	disc.height = 0.01
	disc.radial_segments = 32
	shadow = MeshInstance3D.new()
	shadow.mesh = disc
	var shadow_mat := StandardMaterial3D.new()
	shadow_mat.albedo_color = Color(0.0, 0.0, 0.0, 0.5)
	shadow_mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	shadow_mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	shadow.material_override = shadow_mat
	shadow.position = Vector3(0, 0.035, 0)
	add_child(shadow)
	_build_trail()

func _limb(parent: Node3D, pivot_pos: Vector3, leg: bool) -> Node3D:
	var pivot := Node3D.new()
	pivot.position = pivot_pos
	parent.add_child(pivot)
	var length := 0.9 if leg else 0.78
	_box(pivot, Vector3(0, -length * 0.5, 0), Vector3(0.26 if leg else 0.2, length, 0.28 if leg else 0.22), mat_body)
	_box(pivot, Vector3(0, -length * 0.5, -0.15), Vector3(0.055, length * 0.75, 0.025), mat_glow)
	if leg:
		_box(pivot, Vector3(0, -length - 0.03, -0.12), Vector3(0.31, 0.18, 0.55), mat_body)
		_box(pivot, Vector3(0, -length - 0.12, -0.12), Vector3(0.32, 0.035, 0.57), mat_glow)
	return pivot

func _build_trail() -> void:
	trail = GPUParticles3D.new()
	trail.amount = 32
	trail.lifetime = 0.7
	trail.local_coords = false
	trail.position = Vector3(0, 1.1, 0.3)
	var particle_mat := ParticleProcessMaterial.new()
	particle_mat.direction = Vector3(0, 0.1, 1)
	particle_mat.spread = 18.0
	particle_mat.initial_velocity_min = 1.0
	particle_mat.initial_velocity_max = 2.8
	particle_mat.gravity = Vector3.ZERO
	particle_mat.scale_min = 0.025
	particle_mat.scale_max = 0.075
	particle_mat.color = Color("27ff80")
	trail.process_material = particle_mat
	var quad := QuadMesh.new()
	quad.size = Vector2(0.12, 0.12)
	var m := StandardMaterial3D.new()
	m.albedo_color = Color("4cff97")
	m.emission_enabled = true
	m.emission = Color("20ff78")
	m.emission_energy_multiplier = 2.5
	m.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	m.billboard_mode = BaseMaterial3D.BILLBOARD_ENABLED
	quad.material = m
	trail.draw_pass_1 = quad
	add_child(trail)

func _box(parent: Node3D, pos: Vector3, size: Vector3, material: Material) -> MeshInstance3D:
	var mesh := BoxMesh.new()
	mesh.size = size
	var instance := MeshInstance3D.new()
	instance.mesh = mesh
	instance.material_override = material
	instance.position = pos
	parent.add_child(instance)
	return instance

func reset() -> void:
	lane = 1
	position = Vector3(0, 0, 4.0)
	vertical_velocity = 0.0
	slide_time = 0.0
	run_time = 0.0
	enabled = false
	invulnerable = false
	visual.rotation = Vector3.ZERO
	visual.scale = Vector3.ONE
	trail.emitting = false

func start() -> void:
	enabled = true
	trail.emitting = true

func move(direction: int) -> void:
	if not enabled:
		return
	lane = clampi(lane + direction, 0, 2)

func jump() -> void:
	if not enabled:
		return
	if position.y <= 0.02:
		vertical_velocity = JUMP_VELOCITY
		slide_time = 0.0
		jumped.emit()

func slide() -> void:
	if not enabled:
		return
	if position.y > 0.05:
		vertical_velocity = minf(vertical_velocity, -15.0)
	else:
		slide_time = SLIDE_DURATION
		slid.emit()

func is_sliding() -> bool:
	return slide_time > 0.0

func tick(delta: float, speed: float) -> void:
	run_time += delta * (7.5 + speed * 0.12)
	position.x = lerpf(position.x, LANE_X[lane], 1.0 - exp(-delta * 15.0))
	if enabled:
		if position.y > 0.0 or vertical_velocity > 0.0:
			vertical_velocity -= GRAVITY * delta
			position.y += vertical_velocity * delta
			if position.y <= 0.0:
				position.y = 0.0
				vertical_velocity = 0.0
				landed.emit()
		if slide_time > 0.0:
			slide_time = maxf(0.0, slide_time - delta)
	var swing := sin(run_time) * 0.85 if enabled and position.y < 0.05 and slide_time <= 0.0 else 0.0
	left_arm.rotation.x = swing
	right_arm.rotation.x = -swing
	left_leg.rotation.x = -swing * 0.72
	right_leg.rotation.x = swing * 0.72
	if slide_time > 0.0:
		visual.rotation.x = lerpf(visual.rotation.x, -1.12, 1.0 - exp(-delta * 20.0))
		visual.position.y = lerpf(visual.position.y, 0.22, 1.0 - exp(-delta * 20.0))
	else:
		visual.rotation.x = lerpf(visual.rotation.x, 0.10 if enabled else 0.0, 1.0 - exp(-delta * 15.0))
		visual.position.y = lerpf(visual.position.y, 0.0, 1.0 - exp(-delta * 18.0))
	if not enabled:
		visual.position.y = sin(run_time * 0.35) * 0.025
	visual.rotation.z = lerpf(visual.rotation.z, (LANE_X[lane] - position.x) * -0.07, 1.0 - exp(-delta * 10.0))
	shadow.scale = Vector3.ONE * (1.0 - minf(position.y * 0.1, 0.45))
	trail.emitting = enabled and not invulnerable
