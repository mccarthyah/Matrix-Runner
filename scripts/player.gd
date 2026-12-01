extends Node3D
## Matching native/web cybernetic runner with independent head, elbow and knee pivots.

signal landed
signal jumped
signal slid

const LANE_X := [-2.8, 0.0, 2.8]
const GRAVITY := 30.0
const JUMP_VELOCITY := 11.5
const JUMP_APEX_TIME := JUMP_VELOCITY / GRAVITY
const SLIDE_DURATION := 0.78
const RUNNER_HEIGHT := 2.75 * 0.75
const HEAD_RADIUS := 0.35
const BODY_SCALE := (RUNNER_HEIGHT - HEAD_RADIUS * 2.0) / (2.4 - HEAD_RADIUS)
const HEAD_Y := RUNNER_HEIGHT - HEAD_RADIUS
const HEAD_OFFSET := HEAD_Y - 2.06 * BODY_SCALE
const JUMP_STRIDE_ANGLE := 0.72
const JUMP_LEAD_KNEE_BEND := -0.12
const JUMP_TRAIL_KNEE_BEND := -0.68

var lane := 1
var vertical_velocity := 0.0
var slide_time := 0.0
var slide_direction := -1
var run_time := 0.0
var enabled := false
var invulnerable := false

var visual: Node3D
var torso: MeshInstance3D
var backpack: MeshInstance3D
var visor: MeshInstance3D
var armor_panels: Array[MeshInstance3D] = []
var head_pivot: Node3D
var head: MeshInstance3D
var left_arm: Node3D
var right_arm: Node3D
var left_elbow: Node3D
var right_elbow: Node3D
var left_leg: Node3D
var right_leg: Node3D
var left_knee: Node3D
var right_knee: Node3D
var shadow: MeshInstance3D
var ring: MeshInstance3D
var powerup_ring: MeshInstance3D
var powerup_ring_mat: StandardMaterial3D
var powerup_time := 0.0
var trail: GPUParticles3D
var recovery_glyphs: Array[Dictionary] = []
var recovery_time := 0.0
var shatter_root: Node3D
var shatter_mesh: BoxMesh
var shatter_pieces: Array[Dictionary] = []
var shatter_active := false
var shatter_time := 0.0
var mat_body: StandardMaterial3D
var mat_suit: StandardMaterial3D
var mat_accent: StandardMaterial3D
var mat_visor: StandardMaterial3D

func _ready() -> void:
	_build_materials()
	_build_runner()
	shatter_root = Node3D.new()
	shatter_root.name = "ShatteredRunnerArmor"
	add_child(shatter_root)
	shatter_root.top_level = true
	shatter_root.global_transform = Transform3D.IDENTITY
	shatter_root.visible = false
	shatter_mesh = BoxMesh.new()
	shatter_mesh.size = Vector3.ONE
	position = Vector3(0, 0, 4.0)

func _build_materials() -> void:
	# Ivory ceramic armor, a graphite pressure suit, and orange power conduits.
	mat_body = StandardMaterial3D.new()
	mat_body.albedo_color = Color("e9eee8")
	mat_body.emission_enabled = true
	mat_body.emission = Color("302d25")
	mat_body.emission_energy_multiplier = 0.18
	mat_body.metallic = 0.22
	mat_body.roughness = 0.34
	mat_suit = StandardMaterial3D.new()
	mat_suit.albedo_color = Color("111b1c")
	mat_suit.emission_enabled = true
	mat_suit.emission = Color("03110f")
	mat_suit.emission_energy_multiplier = 0.18
	mat_suit.metallic = 0.16
	mat_suit.roughness = 0.72
	mat_accent = StandardMaterial3D.new()
	mat_accent.albedo_color = Color("ff682e")
	mat_accent.emission_enabled = true
	mat_accent.emission = Color("c9370d")
	mat_accent.emission_energy_multiplier = 1.15
	mat_accent.metallic = 0.28
	mat_accent.roughness = 0.3
	mat_visor = StandardMaterial3D.new()
	mat_visor.albedo_color = Color("061416")
	mat_visor.emission_enabled = true
	mat_visor.emission = Color("063b35")
	mat_visor.emission_energy_multiplier = 0.62
	mat_visor.metallic = 0.85
	mat_visor.roughness = 0.12

func _build_runner() -> void:
	visual = Node3D.new()
	add_child(visual)
	torso = _armor_cylinder(visual, Vector3(0, _body_y(1.56), 0), 0.29, 0.2, 0.68 * BODY_SCALE, mat_body, 0.66)
	torso.name = "LayeredCeramicTorso"
	_armor(_box(visual, Vector3(0, _body_y(1.6), -0.16), Vector3(0.39, 0.4 * BODY_SCALE, 0.065), mat_body))
	backpack = _box(visual, Vector3(0, _body_y(1.57), 0.165), Vector3(0.3, 0.44 * BODY_SCALE, 0.105), mat_suit)
	backpack.name = "IlluminatedPowerSpine"
	_armor(_box(visual, Vector3(0, _body_y(1.57), 0.224), Vector3(0.18, 0.32 * BODY_SCALE, 0.025), mat_visor))
	for x in [-0.105, 0.105]:
		_box(visual, Vector3(x, _body_y(1.57), 0.247), Vector3(0.026, 0.3 * BODY_SCALE, 0.018), mat_accent)
	_box(visual, Vector3(0, _body_y(1.25), 0.02), Vector3(0.38, 0.055, 0.26), mat_accent)
	_sphere(visual, Vector3(0, _body_y(1.06), 0), Vector3(0.23, 0.15, 0.17), mat_suit)
	_armor(_sphere(visual, Vector3(0, _body_y(1.08), 0.11), Vector3(0.19, 0.12, 0.08), mat_body))
	_armor_cylinder(visual, Vector3(0, _body_y(2.01), 0), 0.105, 0.115, 0.16, mat_suit, 1.0)

	# The original head volume is retained as a closed, human-sized helmet.
	head_pivot = Node3D.new()
	head_pivot.position = Vector3(0, _body_y(2.06), 0)
	visual.add_child(head_pivot)
	head = _sphere(head_pivot, Vector3(0, HEAD_OFFSET, 0), Vector3.ONE * HEAD_RADIUS, mat_body)
	head.name = "CyberneticHelmet"
	visor = _sphere(head_pivot, Vector3(0, HEAD_OFFSET + 0.035, -0.294), Vector3(0.295, 0.14, 0.105), mat_visor)
	visor.name = "WraparoundDarkVisor"
	for x in [-0.326, 0.326]:
		_sphere(head_pivot, Vector3(x, HEAD_OFFSET + 0.01, 0), Vector3(0.045, 0.115, 0.13), mat_suit)
		_sphere(head_pivot, Vector3(x * 1.015, HEAD_OFFSET + 0.01, 0.015), Vector3(0.018, 0.055, 0.055), mat_accent)
	_box(head_pivot, Vector3(0, HEAD_OFFSET + 0.02, 0.327), Vector3(0.22, 0.15, 0.035), mat_suit)
	_box(head_pivot, Vector3(0, HEAD_OFFSET + 0.025, 0.35), Vector3(0.04, 0.09, 0.018), mat_accent)
	var helmet_band := TorusMesh.new()
	helmet_band.inner_radius = 0.297
	helmet_band.outer_radius = 0.333
	helmet_band.rings = 32
	helmet_band.ring_segments = 8
	var band_instance := MeshInstance3D.new()
	band_instance.mesh = helmet_band
	band_instance.material_override = mat_suit
	band_instance.rotation.x = PI * 0.5
	band_instance.position = Vector3(0, HEAD_OFFSET - 0.13, 0)
	head_pivot.add_child(band_instance)

	var left_arm_parts := _limb(Vector3(-0.32, _body_y(1.94), 0), false)
	left_arm = left_arm_parts.pivot
	left_elbow = left_arm_parts.lower
	var right_arm_parts := _limb(Vector3(0.32, _body_y(1.94), 0), false)
	right_arm = right_arm_parts.pivot
	right_elbow = right_arm_parts.lower
	var left_leg_parts := _limb(Vector3(-0.16, _body_y(1.01), 0), true)
	left_leg = left_leg_parts.pivot
	left_knee = left_leg_parts.lower
	var right_leg_parts := _limb(Vector3(0.16, _body_y(1.01), 0), true)
	right_leg = right_leg_parts.pivot
	right_knee = right_leg_parts.lower

	var warm_light := OmniLight3D.new()
	warm_light.light_color = Color("ffa36b")
	warm_light.light_energy = 1.4
	warm_light.omni_range = 7.0
	warm_light.position = Vector3(0, 2.6, 1.6)
	add_child(warm_light)

	var disc := CylinderMesh.new()
	disc.top_radius = 0.64
	disc.bottom_radius = 0.64
	disc.height = 0.01
	disc.radial_segments = 32
	shadow = MeshInstance3D.new()
	shadow.mesh = disc
	var shadow_mat := StandardMaterial3D.new()
	shadow_mat.albedo_color = Color(0.0, 0.0, 0.0, 0.58)
	shadow_mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	shadow_mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	shadow.material_override = shadow_mat
	shadow.position = Vector3(0, 0.035, 0)
	add_child(shadow)

	var torus := TorusMesh.new()
	torus.inner_radius = 0.72
	torus.outer_radius = 0.745
	torus.rings = 40
	torus.ring_segments = 8
	ring = MeshInstance3D.new()
	ring.mesh = torus
	var ring_mat := StandardMaterial3D.new()
	ring_mat.albedo_color = Color(1.0, 0.23, 0.08, 0.65)
	ring_mat.emission_enabled = true
	ring_mat.emission = Color("ff6a32")
	ring_mat.emission_energy_multiplier = 0.6
	ring_mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	ring.material_override = ring_mat
	ring.position.y = 0.04
	add_child(ring)
	var powerup_torus := TorusMesh.new()
	powerup_torus.inner_radius = 0.89
	powerup_torus.outer_radius = 0.94
	powerup_torus.rings = 48
	powerup_torus.ring_segments = 8
	powerup_ring = MeshInstance3D.new()
	powerup_ring.mesh = powerup_torus
	powerup_ring_mat = StandardMaterial3D.new()
	powerup_ring_mat.albedo_color = Color(0.35, 0.87, 1.0, 0.72)
	powerup_ring_mat.emission_enabled = true
	powerup_ring_mat.emission = Color("59ddff")
	powerup_ring_mat.emission_energy_multiplier = 1.8
	powerup_ring_mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	powerup_ring_mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	powerup_ring.material_override = powerup_ring_mat
	powerup_ring.position.y = 0.18
	powerup_ring.visible = false
	add_child(powerup_ring)
	_build_trail()
	_build_recovery_glyphs()

static func jump_height_at(time: float) -> float:
	return JUMP_VELOCITY * time - 0.5 * GRAVITY * time * time

func _body_y(value: float) -> float:
	return value * BODY_SCALE

func _limb(pivot_pos: Vector3, leg: bool) -> Dictionary:
	var pivot := Node3D.new()
	pivot.position = pivot_pos
	visual.add_child(pivot)
	var upper_length := (0.43 if leg else 0.35) * BODY_SCALE
	var lower_length := (0.43 if leg else 0.34) * BODY_SCALE
	var radius := 0.09 if leg else 0.076
	_capsule(pivot, Vector3(0, -upper_length * 0.5, 0), radius, upper_length, mat_suit)
	_armor_cylinder(pivot, Vector3(0, -upper_length * 0.43, 0), radius * 1.34, radius * 1.08, upper_length * 0.64, mat_body, 0.88)
	_box(pivot, Vector3(0, -upper_length * 0.43, radius * 0.93), Vector3(radius * 0.42, upper_length * 0.38, 0.025), mat_accent)
	_sphere(pivot, Vector3.ZERO, Vector3.ONE * radius * 1.4, mat_suit)
	var shoulder_radii := Vector3(radius * 1.3, radius * 0.95, radius * 1.15) if leg else Vector3(radius * 1.72, radius * 1.12, radius * 1.45)
	_armor(_sphere(pivot, Vector3(0, -0.025, 0), shoulder_radii, mat_body))

	var lower_pivot := Node3D.new()
	lower_pivot.position.y = -upper_length
	lower_pivot.rotation.x = -0.08 if leg else -0.3
	pivot.add_child(lower_pivot)
	_sphere(lower_pivot, Vector3.ZERO, Vector3.ONE * radius * 1.18, mat_suit)
	_armor(_sphere(lower_pivot, Vector3(0, -0.018, -radius * 0.72), Vector3(radius * 1.18, radius * 0.88, radius * 0.62), mat_body))
	_capsule(lower_pivot, Vector3(0, -lower_length * 0.5, 0), radius * 0.9, lower_length, mat_suit)
	_armor_cylinder(lower_pivot, Vector3(0, -lower_length * 0.5, 0), radius * 1.13, radius * 0.88, lower_length * 0.68, mat_body, 0.86)
	_box(lower_pivot, Vector3(0, -lower_length * 0.48, radius * 0.83), Vector3(radius * 0.36, lower_length * 0.38, 0.022), mat_accent)
	if leg:
		var foot := _capsule(lower_pivot, Vector3(0, -lower_length - 0.025, -0.1), 0.105, 0.39, mat_suit)
		foot.rotation.x = PI * 0.5
		foot.name = "ArmoredRunningBoot"
		_box(lower_pivot, Vector3(0, -lower_length - 0.09, -0.11), Vector3(0.19, 0.035, 0.32), mat_accent)
		_armor(_box(lower_pivot, Vector3(0, -lower_length + 0.005, 0.025), Vector3(0.17, 0.12, 0.16), mat_body))
		pivot.set_meta("boot", foot)
	else:
		var glove := _sphere(lower_pivot, Vector3(0, -lower_length - 0.012, 0), Vector3(0.095, 0.115, 0.088), mat_suit)
		glove.name = "GraphiteGlove"
		_armor_cylinder(lower_pivot, Vector3(0, -lower_length + 0.045, 0), 0.094, 0.086, 0.065, mat_accent, 1.0)
		pivot.set_meta("glove", glove)
	return {"pivot": pivot, "lower": lower_pivot}

func _build_trail() -> void:
	trail = GPUParticles3D.new()
	trail.amount = 32
	trail.lifetime = 0.7
	trail.local_coords = false
	trail.position = Vector3(0, _body_y(1.1), 0.3)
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

func _build_recovery_glyphs() -> void:
	var characters := ["0", "1", "ア", "イ", "カ", "キ", "Σ", "Ψ", "Ω", "シ"]
	var glyph_font: Font = load("res://assets/fonts/DotGothic16-Regular.ttf")
	for i in characters.size():
		var label := Label3D.new()
		label.text = characters[i]
		label.font = glyph_font
		label.font_size = 42
		label.pixel_size = 0.0045
		label.outline_size = 0
		label.billboard = BaseMaterial3D.BILLBOARD_ENABLED
		label.no_depth_test = true
		label.render_priority = 6
		label.modulate = Color(0.45, 1.0, 0.65, 0.0)
		label.visible = false
		add_child(label)
		recovery_glyphs.append({"node": label, "phase": float(i) / characters.size(), "angle": float(i) * 2.4})

func update_recovery_glyphs(delta: float, active: bool, reduced_motion: bool) -> void:
	if not active:
		recovery_time = 0.0
		for data in recovery_glyphs:
			data.node.visible = false
		return
	recovery_time += delta
	for data in recovery_glyphs:
		var label: Label3D = data.node
		var phase: float = float(data.phase) if reduced_motion else fposmod(recovery_time * 0.5 + float(data.phase), 1.0)
		var angle: float = float(data.angle) + (0.0 if reduced_motion else recovery_time * 0.35)
		label.visible = true
		label.position = Vector3(sin(angle) * 0.48, 0.55 + phase * 2.9, 0.2 + cos(angle) * 0.3)
		label.modulate = Color(0.45, 1.0, 0.65, 0.55 if reduced_motion else sin(phase * PI) * 0.72)

func visible_recovery_glyph_count() -> int:
	var count := 0
	for data in recovery_glyphs:
		if data.node.visible and data.node.modulate.a > 0.05:
			count += 1
	return count

func update_powerup_effects(delta: float, magnet_active: bool, boost_active: bool, reduced_motion: bool) -> void:
	powerup_ring.visible = magnet_active or boost_active
	var particle_material := trail.process_material as ParticleProcessMaterial
	particle_material.color = Color("ffbd59") if boost_active else (Color("59ddff") if magnet_active else Color("27ff80"))
	trail.amount = 64 if boost_active else 32
	if not powerup_ring.visible:
		powerup_time = 0.0
		return
	powerup_time += delta
	var tint := Color("ffbd59") if boost_active else Color("59ddff")
	powerup_ring_mat.albedo_color = Color(tint, 0.72)
	powerup_ring_mat.emission = tint
	powerup_ring.scale = Vector3.ONE if reduced_motion else Vector3.ONE * (1.0 + sin(powerup_time * (12.0 if boost_active else 6.0)) * 0.09)
	if not reduced_motion:
		powerup_ring.rotation.y += delta * (3.2 if boost_active else 1.4)

func _armor(mesh_instance: MeshInstance3D) -> MeshInstance3D:
	armor_panels.append(mesh_instance)
	return mesh_instance

func _armor_cylinder(parent: Node3D, pos: Vector3, top_radius: float, bottom_radius: float, height: float, material: Material, depth_scale: float = 0.85) -> MeshInstance3D:
	var mesh := CylinderMesh.new()
	mesh.top_radius = top_radius
	mesh.bottom_radius = bottom_radius
	mesh.height = height
	mesh.radial_segments = 8
	var instance := MeshInstance3D.new()
	instance.mesh = mesh
	instance.material_override = material
	instance.position = pos
	instance.scale.z = depth_scale
	parent.add_child(instance)
	return _armor(instance)

func _box(parent: Node3D, pos: Vector3, size: Vector3, material: Material) -> MeshInstance3D:
	var mesh := BoxMesh.new()
	mesh.size = size
	var instance := MeshInstance3D.new()
	instance.mesh = mesh
	instance.material_override = material
	instance.position = pos
	parent.add_child(instance)
	return instance

func _sphere(parent: Node3D, pos: Vector3, radii: Vector3, material: Material) -> MeshInstance3D:
	var mesh := SphereMesh.new()
	mesh.radius = 1.0
	mesh.height = 2.0
	mesh.radial_segments = 18
	mesh.rings = 12
	var instance := MeshInstance3D.new()
	instance.mesh = mesh
	instance.material_override = material
	instance.position = pos
	instance.scale = radii
	parent.add_child(instance)
	return instance

func _capsule(parent: Node3D, pos: Vector3, radius: float, height: float, material: Material) -> MeshInstance3D:
	var mesh := CapsuleMesh.new()
	mesh.radius = radius
	mesh.height = height
	mesh.radial_segments = 12
	mesh.rings = 4
	var instance := MeshInstance3D.new()
	instance.mesh = mesh
	instance.material_override = material
	instance.position = pos
	parent.add_child(instance)
	return instance

func clear_shatter() -> void:
	for data in shatter_pieces:
		var node: Node3D = data.node
		if is_instance_valid(node):
			shatter_root.remove_child(node)
			node.queue_free()
	shatter_pieces.clear()
	shatter_active = false
	shatter_time = 0.0
	shatter_root.visible = false

func shatter(reduced_motion: bool = false) -> void:
	clear_shatter()
	var sources: Array[MeshInstance3D] = []
	for node in visual.find_children("*", "MeshInstance3D", true, false):
		if node is MeshInstance3D:
			sources.append(node)
	# Weight the broad helmet and torso so every body region contributes fragments.
	var weighted_sources: Array[MeshInstance3D] = sources.duplicate()
	for i in 10:
		weighted_sources.append(head)
	for i in 8:
		weighted_sources.append(torso)
	weighted_sources.append(visor)
	weighted_sources.append(backpack)
	var center := to_global(Vector3(0, RUNNER_HEIGHT * 0.48, 0))
	var motion_scale := 0.35 if reduced_motion else 1.0
	for i in 96:
		var source: MeshInstance3D = weighted_sources[i % weighted_sources.size()]
		var bounds := source.get_aabb()
		var local_point := Vector3(
			randf_range(bounds.position.x, bounds.end.x),
			randf_range(bounds.position.y, bounds.end.y),
			randf_range(bounds.position.z, bounds.end.z)
		)
		var world_point := source.to_global(local_point)
		var piece := MeshInstance3D.new()
		piece.mesh = shatter_mesh
		piece.material_override = source.material_override if source.material_override != null else mat_body
		var size := randf_range(0.04, 0.1)
		piece.scale = Vector3(size * randf_range(0.65, 1.65), size * randf_range(0.8, 1.8), size * randf_range(0.65, 1.65))
		piece.rotation = Vector3(randf_range(-PI, PI), randf_range(-PI, PI), randf_range(-PI, PI))
		shatter_root.add_child(piece)
		piece.position = world_point
		var direction := (world_point - center).normalized()
		if direction.length_squared() < 0.0001:
			direction = Vector3(randf_range(-0.5, 0.5), 0.3, 0.5).normalized()
		var velocity := (direction * randf_range(1.2, 3.6) + Vector3(randf_range(-0.55, 0.55), randf_range(1.3, 3.4), randf_range(0.4, 2.2))) * motion_scale
		var spin := Vector3(randf_range(-5.0, 5.0), randf_range(-5.0, 5.0), randf_range(-5.0, 5.0)) * motion_scale
		shatter_pieces.append({"node": piece, "velocity": velocity, "spin": spin})
	visual.hide()
	shadow.hide()
	ring.hide()
	powerup_ring.hide()
	trail.emitting = false
	shatter_root.visible = true
	shatter_active = true

func tick_shatter(delta: float) -> void:
	if not shatter_active:
		return
	shatter_time += delta
	for data in shatter_pieces:
		var node: Node3D = data.node
		var velocity: Vector3 = data.velocity
		var spin: Vector3 = data.spin
		velocity.y -= 7.5 * delta
		node.position += velocity * delta
		node.rotation += spin * delta
		if node.position.y < 0.035:
			node.position.y = 0.035
			if velocity.y < 0.0:
				velocity.y *= -0.28
			velocity.x *= 0.78
			velocity.z *= 0.78
		data.velocity = velocity

func reset() -> void:
	clear_shatter()
	visual.show()
	shadow.show()
	ring.show()
	lane = 1
	position = Vector3(0, 0, 4.0)
	vertical_velocity = 0.0
	slide_time = 0.0
	slide_direction = -1
	run_time = 0.0
	enabled = false
	invulnerable = false
	visual.rotation = Vector3.ZERO
	visual.position = Vector3.ZERO
	visual.scale = Vector3.ONE
	head_pivot.rotation = Vector3.ZERO
	trail.emitting = false
	update_recovery_glyphs(0.0, false, true)
	update_powerup_effects(0.0, false, false, true)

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
		if lane != 1:
			slide_direction = -1 if lane == 0 else 1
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
	var sliding := slide_time > 0.0
	var airborne := enabled and not sliding and (position.y > 0.02 or absf(vertical_velocity) > 0.01)
	var running := enabled and position.y < 0.05 and not sliding
	var swing := sin(run_time) * 0.85 if running else 0.0
	var pose_blend := 1.0 - exp(-delta * 20.0)

	var mirror_slide := sliding and slide_direction > 0
	var raise_left := sliding and mirror_slide
	var raise_right := sliding and not mirror_slide
	var left_thigh_target := -JUMP_STRIDE_ANGLE if airborne else (1.35 if raise_left else (0.55 if sliding else -swing * 0.72))
	var right_thigh_target := JUMP_STRIDE_ANGLE if airborne else (1.35 if raise_right else (0.55 if sliding else swing * 0.72))
	var left_shin_target := JUMP_TRAIL_KNEE_BEND if airborne else (-1.65 if raise_left else (0.05 if sliding else (-0.08 - maxf(0.0, swing) * 0.72 if running else -0.08)))
	var right_shin_target := JUMP_LEAD_KNEE_BEND if airborne else (-1.65 if raise_right else (0.05 if sliding else (-0.08 - maxf(0.0, -swing) * 0.72 if running else -0.08)))
	var left_hip_target := -0.55 if raise_left else 0.0
	var right_hip_target := 0.55 if raise_right else 0.0
	var left_arm_target := (-0.7 if mirror_slide else -0.5) if sliding else swing
	var right_arm_target := (-0.5 if mirror_slide else -0.7) if sliding else -swing
	var left_elbow_target := (-0.55 if mirror_slide else -0.45) if sliding else -0.3 - maxf(0.0, -swing) * 0.25
	var right_elbow_target := (-0.45 if mirror_slide else -0.55) if sliding else -0.3 - maxf(0.0, swing) * 0.25

	# Positive body tilt sends the feet forward and shoulders back.
	left_arm.rotation.x = lerpf(left_arm.rotation.x, left_arm_target, pose_blend)
	right_arm.rotation.x = lerpf(right_arm.rotation.x, right_arm_target, pose_blend)
	left_leg.rotation.x = lerpf(left_leg.rotation.x, left_thigh_target, pose_blend)
	right_leg.rotation.x = lerpf(right_leg.rotation.x, right_thigh_target, pose_blend)
	# Airborne hips stay neutral while the thighs hold a fore-aft running stride.
	left_leg.rotation.z = lerpf(left_leg.rotation.z, left_hip_target, pose_blend)
	right_leg.rotation.z = lerpf(right_leg.rotation.z, right_hip_target, pose_blend)
	left_knee.rotation.x = lerpf(left_knee.rotation.x, left_shin_target, pose_blend)
	right_knee.rotation.x = lerpf(right_knee.rotation.x, right_shin_target, pose_blend)
	left_elbow.rotation.x = lerpf(left_elbow.rotation.x, left_elbow_target, pose_blend)
	right_elbow.rotation.x = lerpf(right_elbow.rotation.x, right_elbow_target, pose_blend)

	# The head tucks forward relative to the reclined torso, not head-first.
	head_pivot.rotation.x = lerpf(head_pivot.rotation.x, -1.4 if sliding else 0.0, pose_blend)
	visual.rotation.x = lerpf(visual.rotation.x, 1.0 if sliding else (0.10 if enabled else 0.0), pose_blend)
	var target_yaw := float(slide_direction) if sliding else (sin(run_time) * 0.035 if running else 0.0)
	visual.rotation.y = lerpf(visual.rotation.y, target_yaw, pose_blend)
	var target_y := 0.16 if sliding else (absf(sin(run_time)) * 0.035 if running else 0.0)
	visual.position.y = lerpf(visual.position.y, target_y, 1.0 - exp(-delta * 18.0))
	if not enabled:
		visual.position.y = sin(run_time * 0.35) * 0.025
	visual.rotation.z = lerpf(visual.rotation.z, (LANE_X[lane] - position.x) * -0.07, 1.0 - exp(-delta * 10.0))
	shadow.scale = Vector3.ONE * (1.0 - minf(position.y * 0.1, 0.45))
	ring.scale = Vector3.ONE * (1.0 + sin(run_time * 0.4) * 0.07)
	trail.emitting = enabled and not invulnerable
