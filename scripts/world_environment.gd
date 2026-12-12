extends Node3D
## Procedural cyberpunk world: a recycled neon causeway inside cascading code.

const GameConfig = preload("res://scripts/game_config.gd")

const CHUNK_LENGTH := 24.0
const CHUNK_COUNT := 9
const TRACK_WIDTH := 9.6
const LANES := [-2.8, 0.0, 2.8]
# Overall brightness: exposure and both bloom gains sit 10% below
# the values device testing first approved (exposure 1.05, intensity
# 0.85, response 1.25). A 20% cut went too far - glow response is
# applied squared in the gather pass, so halos lost roughly 60% of
# their energy and read as unlit. Halfway back restores the halos
# while keeping the scene calmer than the original tuning.
const GLOW_STRENGTH := 0.77
const GLOW_THRESHOLD := 0.3
const GLOW_RESPONSE := 1.12
const GLOW_BLOOM := 0.08
const GLOW_LEVELS := [0.7, 0.9, 1.0, 1.0, 0.9, 0.8, 0.6]
const TONEMAP_EXPOSURE := 0.95
const GLYPH_EMISSION := 2.2
# Near-camera bloom control. Godot's glow pass is screen-space and has
# no distance term, so emissive geometry that sweeps past the lens
# (track rails, glyph rain, obstacles) floods the foreground with
# bloom even though the same glow reads perfectly at distance. The
# world therefore fades emission energy as geometry closes on the
# camera plane: full strength NEAR_GLOW_RANGE units ahead of it,
# down to NEAR_GLOW_FLOOR at the plane itself. Distant neon - the
# glow the player actually looks at - is untouched.
# Camera plane in course space: Main.PLAYER_Z (4) + chase distance (8.5).
const CAMERA_LOCAL_Z := 12.5
const NEAR_GLOW_RANGE := 30.0
const NEAR_GLOW_FLOOR := 0.3
const AREA_PROFILES := [
	{"name": "NEON CAUSEWAY", "code": "SECTOR 07", "accent": "2b8cff", "window": "1d78d1", "dim": "164b8c", "fog": "050d22", "background": "01040d"},
	{"name": "THE ARCHIVE", "code": "ARCHIVE 12", "accent": "36d6c8", "window": "2a9fa5", "dim": "15505d", "fog": "061a1d", "background": "020b0e"},
	{"name": "REACTOR", "code": "REACTOR 03", "accent": "ff9b58", "window": "d16b35", "dim": "683720", "fog": "1b0d09", "background": "0d0503"},
	{"name": "CORE", "code": "CORE 00", "accent": "b48cff", "window": "8158d1", "dim": "3f2868", "fog": "120a20", "background": "07030f"},
]

var atmosphere: Environment
var area_index := 0
var area: Dictionary = AREA_PROFILES[0]
var horizon: Label3D
var chunks: Array[Node3D] = []
var glyph_streams: Array[Dictionary] = []
var rain_maps: Array[Dictionary] = []
var transition_gates: Array[Node3D] = []
var transition_gate_material: StandardMaterial3D
var rng := RandomNumberGenerator.new()
var elapsed := 0.0
var reduced_motion := false
var has_forward_limit := false
var forward_limit := 0.0

var mat_floor: StandardMaterial3D
var mat_edge: StandardMaterial3D
var mat_dim: StandardMaterial3D
var mat_dark: StandardMaterial3D
var mat_building: StandardMaterial3D
var mat_window: StandardMaterial3D
# Per-chunk duplicates of the materials above (same colours, own
# emission energy) so each chunk can fade its glow near the camera
# without affecting chunks still far down the course.
var chunk_materials: Array[Dictionary] = []
var chunk_glow_scales: Array[float] = []

func _ready() -> void:
	rng.seed = 0x4d415452
	_make_materials()
	_build_environment()
	for i in CHUNK_COUNT:
		var mats: Dictionary = {
			"floor": mat_floor.duplicate(),
			"edge": mat_edge.duplicate(),
			"dim": mat_dim.duplicate(),
			"dark": mat_dark.duplicate(),
			"building": mat_building.duplicate(),
			"window": mat_window.duplicate(),
		}
		for mat in mats.values():
			mat.set_meta("base_energy", mat.emission_energy_multiplier)
		chunk_materials.append(mats)
		chunk_glow_scales.append(1.0)
		var chunk := _make_chunk(i, mats)
		chunk.position.z = 12.0 - float(i) * CHUNK_LENGTH
		add_child(chunk)
		chunks.append(chunk)
	_make_code_rain()
	horizon = Label3D.new()
	horizon.font_size = 38
	horizon.outline_size = 5
	horizon.position = Vector3(0, 9, -155)
	horizon.modulate = Color("59baff") * 1.35
	add_child(horizon)
	set_area(0)

func set_area(index: int) -> void:
	clear_area_transition()
	area_index = posmod(index, AREA_PROFILES.size())
	area = AREA_PROFILES[area_index]
	mat_edge.albedo_color = Color(area.accent)
	mat_edge.emission = Color(area.accent)
	mat_dim.albedo_color = Color(area.dim)
	mat_dim.emission = Color(area.dim)
	mat_window.albedo_color = Color(area.window)
	mat_window.emission = Color(area.window)
	atmosphere.background_color = Color(area.background)
	atmosphere.fog_light_color = Color(area.fog)
	_set_horizon(area)
	_sync_chunk_materials()

func set_area_transition(index: int, progress: float) -> void:
	var target: Dictionary = AREA_PROFILES[posmod(index, AREA_PROFILES.size())]
	var t := smoothstep(0.0, 1.0, clampf(progress, 0.0, 1.0))
	mat_edge.albedo_color = Color(area.accent).lerp(Color(target.accent), t)
	mat_edge.emission = mat_edge.albedo_color
	mat_dim.albedo_color = Color(area.dim).lerp(Color(target.dim), t)
	mat_dim.emission = mat_dim.albedo_color
	mat_window.albedo_color = Color(area.window).lerp(Color(target.window), t)
	mat_window.emission = mat_window.albedo_color
	atmosphere.background_color = Color(area.background).lerp(Color(target.background), t)
	atmosphere.fog_light_color = Color(area.fog).lerp(Color(target.fog), t)
	_set_horizon(area if t < 0.5 else target)
	_sync_chunk_materials()

func create_area_transition(index: int, start_at: float, current_distance: float) -> void:
	clear_area_transition()
	var target: Dictionary = AREA_PROFILES[index]
	transition_gate_material = _material(Color(target.accent), Color(target.accent), 1.2, 0.35)
	for section in 4:
		var gate := Node3D.new()
		gate.name = "AreaTransition%d" % section
		gate.position.z = 4.0 - (start_at - current_distance) - float(section) * 30.0
		var gate_material := transition_gate_material.duplicate() as StandardMaterial3D
		gate_material.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
		gate.set_meta("transition_material", gate_material)
		gate.set_meta("transition_labels", [])
		for side in [-1, 1]:
			_box(gate, Vector3(float(side) * 4.65, 2.15, 0), Vector3(0.11, 4.3, 0.11), gate_material)
		_box(gate, Vector3(0, 4.3, 0), Vector3(9.4, 0.11, 0.11), gate_material)
		_box(gate, Vector3(0, 0.025, 0), Vector3(9.3, 0.035, 0.2), gate_material)
		if section == 0 or section == 3:
			var sign := Label3D.new()
			sign.text = "%s // %s" % [target.name, "TRANSITION" if section == 0 else "ONLINE"]
			sign.font = load("res://assets/fonts/DejaVuSansMono-Bold.ttf")
			sign.font_size = 42
			sign.pixel_size = 0.009
			sign.modulate = Color(target.accent) * 1.35
			sign.outline_size = 0
			sign.position = Vector3(0, 4.85, 0.04)
			gate.add_child(sign)
			var labels: Array = gate.get_meta("transition_labels")
			labels.append(sign)
			gate.set_meta("transition_labels", labels)
		add_child(gate)
		transition_gates.append(gate)

func clear_area_transition() -> void:
	for gate in transition_gates:
		gate.queue_free()
	transition_gates.clear()
	transition_gate_material = null

## Emission scale for geometry at course-space z: 1.0 far down the
## course, NEAR_GLOW_FLOOR at the camera plane. See the constants.
func near_glow_scale(z: float) -> float:
	var ahead := CAMERA_LOCAL_Z - z
	return lerpf(NEAR_GLOW_FLOOR, 1.0, clampf(ahead / NEAR_GLOW_RANGE, 0.0, 1.0))

func _sync_chunk_materials() -> void:
	# Per-chunk copies track the shared materials' area colours; only
	# their emission energy is chunk-local (the near-camera fade).
	for mats in chunk_materials:
		for key in ["edge", "dim", "window"]:
			var source: StandardMaterial3D = get("mat_" + key)
			var copy: StandardMaterial3D = mats[key]
			copy.albedo_color = source.albedo_color
			copy.emission = source.emission

func _apply_chunk_glow() -> void:
	for i in chunks.size():
		var scale := near_glow_scale(chunks[i].position.z)
		# Most chunks are beyond the fade range. Their materials already have
		# the right energy; recycling a faded chunk restores it on this path.
		if scale == chunk_glow_scales[i]:
			continue
		chunk_glow_scales[i] = scale
		for mat in chunk_materials[i].values():
			mat.emission_energy_multiplier = float(mat.get_meta("base_energy")) * scale

func _set_horizon(profile: Dictionary) -> void:
	if horizon.get_meta("area_code", "") == profile.code:
		return
	horizon.set_meta("area_code", profile.code)
	horizon.text = "%s // %s\nDATA STREAM ONLINE" % [profile.code, profile.name]
	horizon.modulate = Color(profile.accent) * 1.35

func _make_materials() -> void:
	mat_floor = _material(Color("030914"), Color("000a24"), 0.35, 0.72)
	mat_edge = _material(Color("43a5ff"), Color("187dff"), 2.8, 0.35)
	mat_dim = _material(Color("164b8c"), Color("062454"), 1.0, 0.65)
	mat_dark = _material(Color("02050d"), Color.BLACK, 0.0, 0.85)
	mat_building = _material(Color("020817"), Color("000d29"), 0.25, 0.9)
	mat_window = _material(Color("1d78d1"), Color("167dff"), 1.5, 0.6)

func _material(albedo: Color, emission: Color, energy: float, roughness: float) -> StandardMaterial3D:
	var m := StandardMaterial3D.new()
	m.albedo_color = albedo
	m.emission_enabled = energy > 0.0
	m.emission = emission
	m.emission_energy_multiplier = energy
	m.roughness = roughness
	m.metallic = 0.25
	return m

func _build_environment() -> void:
	var environment := WorldEnvironment.new()
	var env := Environment.new()
	env.background_mode = Environment.BG_COLOR
	env.background_color = Color("01040d")
	env.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
	env.ambient_light_color = Color("1b4f87")
	env.ambient_light_energy = 0.42
	env.tonemap_mode = Environment.TONE_MAPPER_FILMIC
	env.tonemap_exposure = TONEMAP_EXPOSURE
	# Emissive glyphs, halos, signs, and obstacle trim share the neon bloom.
	# Match the web edition's UnrealBloom composite: additive blending
	# (Godot's default Screen blend saturates toward white and reads far
	# weaker), a response above 1.0 (glow_strength is applied squared in
	# the gather pass), a small bloom floor so mid-bright neon halos too,
	# and level strengths weighted toward the wide levels that give the
	# web's 0.55-radius spread.
	env.glow_enabled = true
	env.glow_blend_mode = Environment.GLOW_BLEND_MODE_ADDITIVE
	env.glow_intensity = GLOW_STRENGTH
	env.glow_strength = GLOW_RESPONSE
	env.glow_bloom = GLOW_BLOOM
	env.glow_hdr_threshold = GLOW_THRESHOLD
	for level in GLOW_LEVELS.size():
		env.set("glow_levels/%d" % (level + 1), GLOW_LEVELS[level])
	env.fog_enabled = true
	env.fog_light_color = Color("050d22")
	env.fog_light_energy = 0.55
	env.fog_density = 0.011
	env.fog_sky_affect = 1.0
	environment.environment = env
	atmosphere = env
	add_child(environment)

	var key := DirectionalLight3D.new()
	# Light3D defaults to every layer. Keep the fixed world lights off the
	# reflected characters, whose complete rig is owned by player.gd.
	key.light_cull_mask = int(GameConfig.data().character_lighting.world_layer_mask)
	key.rotation_degrees = Vector3(-52, -28, 0)
	key.light_color = Color("9acaff")
	key.light_energy = 0.65
	key.shadow_enabled = true
	key.directional_shadow_max_distance = 55.0
	add_child(key)

	var rim := DirectionalLight3D.new()
	rim.light_cull_mask = int(GameConfig.data().character_lighting.world_layer_mask)
	rim.rotation_degrees = Vector3(-25, 145, 0)
	rim.light_color = Color("267dff")
	rim.light_energy = 0.45
	add_child(rim)

# Each chunk recycles independently. Its track can disappear at a turn
# while the surrounding buildings stay visible, so batch them separately.
func _batch_box(groups: Dictionary, pos: Vector3, size: Vector3, material: Material) -> void:
	if not groups.has(material):
		groups[material] = []
	groups[material].append(Transform3D(Basis.from_scale(size), pos))

func _add_batch(parent: Node3D, mesh: Mesh, material: Material, count: int, colors := false) -> MultiMesh:
	var batch := MultiMesh.new()
	batch.transform_format = MultiMesh.TRANSFORM_3D
	batch.use_colors = colors
	batch.mesh = mesh
	batch.instance_count = count
	var instance := MultiMeshInstance3D.new()
	instance.multimesh = batch
	instance.material_override = material
	parent.add_child(instance)
	return batch

func _build_boxes(parent: Node3D, groups: Dictionary) -> void:
	var cube := BoxMesh.new()
	cube.size = Vector3.ONE
	for material in groups:
		var transforms: Array = groups[material]
		var batch := _add_batch(parent, cube, material, transforms.size())
		for i in transforms.size():
			batch.set_instance_transform(i, transforms[i])

func _make_chunk(index: int, mats: Dictionary) -> Node3D:
	var c_floor: StandardMaterial3D = mats["floor"]
	var c_edge: StandardMaterial3D = mats["edge"]
	var c_dim: StandardMaterial3D = mats["dim"]
	var c_dark: StandardMaterial3D = mats["dark"]
	var chunk := Node3D.new()
	chunk.name = "Sector%02d" % index
	var track := Node3D.new()
	track.name = "StraightTrack"
	chunk.add_child(track)
	chunk.set_meta("track", track)
	var road := {}
	var city := {}
	_batch_box(road, Vector3(0, -0.3, 0), Vector3(TRACK_WIDTH, 0.55, CHUNK_LENGTH), c_floor)
	# Deep illuminated seams make forward motion readable.
	for x in [-4.75, -1.4, 1.4, 4.75]:
		_batch_box(road, Vector3(x, 0.005, 0), Vector3(0.035, 0.025, CHUNK_LENGTH), c_dim if absf(x) < 4.0 else c_edge)
	for z in [-11.8, 0.0, 11.8]:
		_batch_box(road, Vector3(0, 0.008, z), Vector3(TRACK_WIDTH, 0.018, 0.035), c_dim)
	# Broken lane dashes and chevrons.
	for lane_x in LANES:
		for z in [-8.0, 0.0, 8.0]:
			_batch_box(road, Vector3(lane_x, 0.018, z), Vector3(0.22, 0.022, 1.15), c_dim)
	# Understructure and side rails.
	for side in [-1.0, 1.0]:
		_batch_box(road, Vector3(side * 5.05, -0.8, 0), Vector3(0.35, 1.25, CHUNK_LENGTH), c_dark)
		_batch_box(road, Vector3(side * 5.15, 0.18, 0), Vector3(0.06, 0.08, CHUNK_LENGTH), c_edge)
		for z in [-10.0, -5.0, 0.0, 5.0, 10.0]:
			_batch_box(road, Vector3(side * 5.15, 0.05, z), Vector3(0.12, 0.38, 0.12), c_dim)
		_build_city_side(city, side, index, mats)
	_build_boxes(track, road)
	_build_boxes(chunk, city)
	return chunk

func set_forward_limit(limit = null) -> void:
	has_forward_limit = limit != null
	if has_forward_limit:
		forward_limit = float(limit)
	_apply_forward_limit()

func _apply_forward_limit() -> void:
	for chunk in chunks:
		var track: Node3D = chunk.get_meta("track")
		# The junction's solid apron covers the near end of a hidden straddling sector.
		track.visible = not has_forward_limit or chunk.position.z - CHUNK_LENGTH * 0.5 >= forward_limit

func forward_track_chunk_count() -> int:
	if not has_forward_limit:
		return 0
	var count := 0
	for chunk in chunks:
		var track: Node3D = chunk.get_meta("track")
		if track.visible and chunk.position.z - CHUNK_LENGTH * 0.5 < forward_limit - 0.001:
			count += 1
	return count

func _build_city_side(city: Dictionary, side: float, index: int, mats: Dictionary) -> void:
	var c_building: StandardMaterial3D = mats["building"]
	var c_window: StandardMaterial3D = mats["window"]
	var c_dim: StandardMaterial3D = mats["dim"]
	for j in 3:
		var height := rng.randf_range(5.0, 19.0)
		var width := rng.randf_range(3.0, 6.0)
		var depth := rng.randf_range(4.5, 7.5)
		var x := side * rng.randf_range(10.0, 19.0)
		var z := -8.0 + float(j) * 8.0 + rng.randf_range(-1.5, 1.5)
		_batch_box(city, Vector3(x, height * 0.5 - 2.0, z), Vector3(width, height, depth), c_building)
		# Architectural ribs and sparse lit windows.
		for y in range(1, int(height), 2):
			if rng.randf() > 0.3:
				var face_x := x - side * (width * 0.5 + 0.015)
				_batch_box(city, Vector3(face_x, float(y) - 1.8, z), Vector3(0.025, 0.055, depth * 0.72), c_window if rng.randf() > 0.6 else c_dim)
		for local_z in [-depth * 0.42, depth * 0.42]:
			_batch_box(city, Vector3(x - side * (width * 0.5 + 0.025), height * 0.5 - 2.0, z + local_z), Vector3(0.035, height * 0.92, 0.045), c_dim)
		# Rooftop antenna.
		if (index + j) % 2 == 0:
			_batch_box(city, Vector3(x, height - 0.8, z), Vector3(0.045, 3.0, 0.045), c_dim)

func _make_code_rain() -> void:
	# One additive batch per texture. Instance alpha carries brightness
	# and distance fade without changing the other streams in the batch.
	var quad := QuadMesh.new()
	quad.size = Vector2.ONE
	const STREAM_COUNT := 192
	const VARIANT_COUNT := 18
	for variant in VARIANT_COUNT:
		var texture: Texture2D = load("res://assets/rain/rain_%02d.png" % variant)
		var material := StandardMaterial3D.new()
		material.albedo_texture = texture
		material.vertex_color_use_as_albedo = true
		material.emission_enabled = true
		material.emission = Color.WHITE
		material.emission_texture = texture
		material.emission_energy_multiplier = GLYPH_EMISSION
		material.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
		material.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
		material.blend_mode = BaseMaterial3D.BLEND_MODE_ADD
		material.cull_mode = BaseMaterial3D.CULL_DISABLED
		material.texture_repeat = true
		material.disable_fog = true
		var count := ceili(float(STREAM_COUNT - variant) / VARIANT_COUNT)
		var batch := _add_batch(self, quad, material, count, true)
		rain_maps.append({"material": material, "batch": batch, "speed": rng.randf_range(0.045, 0.11)})

	for i in STREAM_COUNT:
		var deep := i >= 108
		var variant := i % VARIANT_COUNT
		var brightness := rng.randi_range(0, 1) if deep else rng.randi_range(1, 2)
		var side := -1.0 if i % 2 == 0 else 1.0
		var curtain_width := 18.0 if rng.randf() < 0.65 else 44.0
		var x := rng.randf_range(-curtain_width * 0.5, curtain_width * 0.5) if deep else side * rng.randf_range(6.0, 19.0)
		var y := rng.randf_range(3.0, 18.0)
		var z := rng.randf_range(-142.0, -26.0) if deep else rng.randf_range(-150.0, 12.0)
		var size := Vector3(rng.randf_range(0.65, 1.25), rng.randf_range(12.0, 24.0), 1.0)
		var basis := Basis(Vector3.UP, 0.0 if deep else side * -0.08) * Basis.from_scale(size)
		var stream := {
			"batch": rain_maps[variant].batch, "index": floori(float(i) / VARIANT_COUNT),
			"transform": Transform3D(basis, Vector3(x, y, z)), "alpha": [0.14, 0.32, 0.62][brightness],
			"speed": rng.randf_range(2.2, 7.0), "reset_y": rng.randf_range(17.0, 29.0)
		}
		glyph_streams.append(stream)
		_write_stream(stream)

func _write_stream(stream: Dictionary) -> void:
	var batch: MultiMesh = stream.batch
	var pose: Transform3D = stream.transform
	batch.set_instance_transform(stream.index, pose)
	batch.set_instance_color(stream.index, Color(1, 1, 1, stream.alpha * near_glow_scale(pose.origin.z)))

func advance(distance: float, delta: float) -> void:
	elapsed += delta
	for gate in transition_gates:
		gate.position.z += distance
		var fade := clampf((-gate.position.z - 1.0) / 12.0, 0.0, 1.0)
		gate.visible = fade > 0.01
		var gate_material: StandardMaterial3D = gate.get_meta("transition_material")
		var gate_color := gate_material.albedo_color
		gate_color.a = fade
		gate_material.albedo_color = gate_color
		for sign in gate.get_meta("transition_labels", []):
			var sign_color: Color = sign.modulate
			sign_color.a = fade * 0.9
			sign.modulate = sign_color
	for chunk in chunks:
		chunk.position.z += distance
		if chunk.position.z > CHUNK_LENGTH + 12.0:
			chunk.position.z -= CHUNK_LENGTH * CHUNK_COUNT
	_apply_forward_limit()
	_apply_chunk_glow()
	for stream in glyph_streams:
		var pose: Transform3D = stream.transform
		pose.origin.z += distance * 0.35
		if pose.origin.z > 14.0:
			pose.origin.z -= 164.0
		if not reduced_motion:
			pose.origin.y -= float(stream.speed) * delta
			if pose.origin.y < -12.0:
				pose.origin.y = float(stream.reset_y)
		stream.transform = pose
		_write_stream(stream)
	if not reduced_motion:
		for rain in rain_maps:
			var material: StandardMaterial3D = rain.material
			material.uv1_offset.y -= delta * float(rain.speed)

func _box(parent: Node3D, pos: Vector3, size: Vector3, material: Material) -> MeshInstance3D:
	var mesh := BoxMesh.new()
	mesh.size = size
	var instance := MeshInstance3D.new()
	instance.mesh = mesh
	instance.material_override = material
	instance.position = pos
	parent.add_child(instance)
	return instance
