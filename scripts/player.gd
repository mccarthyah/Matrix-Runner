extends Node3D
## Shared cyberpunk skeletal operative with a retained procedural pose driver.

const GameConfig = preload("res://scripts/game_config.gd")

signal landed
signal jumped
signal slid

const LANE_X := [-2.8, 0.0, 2.8]
const GRAVITY := 30.0
const JUMP_VELOCITY := 11.5
const JUMP_APEX_TIME := JUMP_VELOCITY / GRAVITY
# The slide window and the authored clip's driven length are deliberately equal:
# the clip dips into its crouch and comes back up, so stretching it across the
# whole slide holds a low silhouette for the sliding duration instead of dipping
# once and popping back to the run.
const SLIDE_DURATION := 1.15
const RUNNER_HEIGHT := 2.75 * 0.75
const HALO_OPACITY := 0.75
const HEAD_RADIUS := 0.145
const BODY_SCALE := RUNNER_HEIGHT / 2.0625
const HEAD_Y := 1.86 * BODY_SCALE
const HEAD_OFFSET := HEAD_Y - 1.69 * BODY_SCALE
const JUMP_STRIDE_ANGLE := 0.72
const JUMP_LEAD_KNEE_BEND := -0.12
const JUMP_TRAIL_KNEE_BEND := -0.68

var character_id := "operative"
var menu_presentation := false
var menu_yaw := 0.0

var lane := 1
var vertical_velocity := 0.0
var grounded := true
var ground_height := 0.0
var slide_time := 0.0
var slide_direction := -1
# 1 = right-directed pose, -1 = its mirror; the accepted authored slide is right.
var slide_mirror := 1.0
# The side the model is mirrored toward, shared by run, jump and slide
# alike (the web edition's mirrorSide): the last non-centre lane the
# runner occupied. One memory for every pose is what keeps the model
# from flipping after a slide: the slide is only ever the run's own
# reflection continued, never a temporary one to unwind.
var mirror_side := 1
var restart_slide_clip := false
var run_time := 0.0
var enabled := false
var invulnerable := false
var turn_yaw := 0.0

var visual: Node3D
var torso: MeshInstance3D
var backpack: MeshInstance3D
var visor: MeshInstance3D
var gear_panels: Array[MeshInstance3D] = []
var head_pivot: Node3D
var hood: MeshInstance3D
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
var character_rim_light: OmniLight3D
var character_lights: Array[Light3D] = []
var powerup_time := 0.0
var trail: GPUParticles3D
var trail_mat: StandardMaterial3D
var recovery_glyphs: Array[Dictionary] = []
var recovery_time := 0.0
var shatter_root: Node3D
var shatter_mesh: BoxMesh
var shatter_pieces: Array[Dictionary] = []
var shatter_active := false
var shatter_time := 0.0
var shatter_floor := 0.0
var mat_fabric: StandardMaterial3D
var mat_vest: StandardMaterial3D
var mat_pants: StandardMaterial3D
var mat_skin: StandardMaterial3D
var mat_sole: StandardMaterial3D
var mat_suit: StandardMaterial3D
var mat_accent: StandardMaterial3D
var mat_visor: StandardMaterial3D

var imported := false
var asset_name := ""
var authored_animation := false
var model: Node3D
var procedural_root: Node3D
var skeleton: Skeleton3D
var animation_player: AnimationPlayer
var animation_name := "procedural"
var model_meshes: Array[MeshInstance3D] = []
var mesh_arrays: Dictionary = {}
var skinned_mesh_count := 0
var skeleton_bone_count := 0
var model_height := 0.0
var model_triangles := 0
var model_scale := 1.0
var _slide_rest: Array[Transform3D] = []
var _slide_pairs: Array[int] = []
var _slide_source: Array[Transform3D] = []

func _ready() -> void:
	_build_materials()
	_build_runner()
	for mesh in visual.find_children("*", "MeshInstance3D", true, false):
		mesh.layers = int(GameConfig.data().character_lighting.layer_mask)
	_build_imported_runner()
	shatter_root = Node3D.new()
	shatter_root.name = "ShatteredMatrixOperative"
	add_child(shatter_root)
	shatter_root.top_level = true
	shatter_root.global_transform = Transform3D.IDENTITY
	shatter_root.visible = false
	shatter_mesh = BoxMesh.new()
	shatter_mesh.size = Vector3.ONE
	position = Vector3(0, 0, 4.0)

func _build_character_lights() -> void:
	var config: Dictionary = GameConfig.data().character_lighting
	for role in ["warm", "rim", "key", "fill"]:
		var profile: Dictionary = config[role]
		var light: Light3D
		var rest := Transform3D.IDENTITY
		if role in ["warm", "rim"]:
			var omni := OmniLight3D.new()
			omni.omni_range = float(profile.range)
			light = omni
			var pos: Array = profile.position
			rest.origin = Vector3(pos[0], pos[1], pos[2])
			if role == "rim":
				character_rim_light = omni
		else:
			light = DirectionalLight3D.new()
			var angles: Array = profile.rotation_degrees
			rest.basis = Basis.from_euler(Vector3(angles[0], angles[1], angles[2]) * PI / 180.0)
		light.name = "Character" + role.capitalize()
		light.light_color = Color(profile.color)
		light.light_energy = float(profile.energy)
		light.light_cull_mask = int(config.layer_mask)
		light.set_meta("rest_transform", rest)
		add_child(light)
		character_lights.append(light)
	_update_character_lighting()

func _update_character_lighting() -> void:
	# Reflect every light with the presentation, including the directional neon
	# fill. The world's unreflected lights only affect layer 1. Keep the lights'
	# own bases right-handed; a reflected light node is not a valid light rig.
	# Menu facing is a turn toward the camera, not a lane reflection: keep
	# the original front fill during that turn instead of lighting the back.
	var lighting_frame := Transform3D(Basis(Vector3.UP, -menu_yaw) * visual.basis, visual.position)
	for light in character_lights:
		var rest: Transform3D = light.get_meta("rest_transform")
		light.position = lighting_frame * rest.origin
		if light is DirectionalLight3D:
			var direction := (lighting_frame.basis * rest.basis * Vector3.FORWARD).normalized()
			var up := (lighting_frame.basis * Vector3.UP).normalized()
			light.basis = Basis.looking_at(direction, up)

func _make_material(hex: String, roughness: float, metallic: float = 0.0, glow: float = 0.05) -> StandardMaterial3D:
	var material := StandardMaterial3D.new()
	material.albedo_color = Color(hex)
	material.roughness = roughness
	material.metallic = metallic
	material.emission_enabled = glow > 0.0
	material.emission = Color(hex).darkened(0.75)
	material.emission_energy_multiplier = glow
	return material

func _build_materials() -> void:
	# Layered tactical fabrics, visible skin, and restrained cybernetic accents.
	mat_fabric = _make_material("293338", 0.94, 0.0, 0.08)
	mat_vest = _make_material("3b4541", 0.82, 0.04, 0.06)
	mat_pants = _make_material("1c2529", 0.96, 0.0, 0.05)
	mat_suit = _make_material("11191c", 0.86, 0.0, 0.06)
	mat_skin = _make_material("9b6b50", 0.88, 0.0, 0.05)
	mat_sole = _make_material("747c76", 0.78, 0.0, 0.03)
	mat_accent = _make_material("ff7040", 0.46, 0.12, 0.78)
	mat_accent.emission = Color("c9370d")
	mat_visor = _make_material("071719", 0.16, 0.68, 0.52)
	mat_visor.emission = Color("072c52")

func _tailored(parent: Node3D, sections: Array, material: Material, segments: int = 24) -> MeshInstance3D:
	# Smooth elliptical rings match the contoured WebGL clothing geometry.
	var surface := SurfaceTool.new()
	surface.begin(Mesh.PRIMITIVE_TRIANGLES)
	surface.set_smooth_group(0)
	for section in sections:
		for segment in segments:
			var angle := float(segment) / segments * TAU
			surface.add_vertex(Vector3(cos(angle) * float(section[1]), float(section[0]), sin(angle) * float(section[2]) + float(section[3]) if section.size() > 3 else sin(angle) * float(section[2])))
	for ring_index in range(sections.size() - 1):
		for segment in segments:
			var next := (segment + 1) % segments
			var a: int = ring_index * segments + segment
			var b: int = ring_index * segments + next
			var c: int = (ring_index + 1) * segments + segment
			var d: int = (ring_index + 1) * segments + next
			for index in [a, b, c, b, d, c]:
				surface.add_index(index)
	var bottom := sections.size() * segments
	surface.add_vertex(Vector3(0, float(sections[0][0]), float(sections[0][3]) if sections[0].size() > 3 else 0.0))
	var top := bottom + 1
	var last: Array = sections[sections.size() - 1]
	surface.add_vertex(Vector3(0, float(last[0]), float(last[3]) if last.size() > 3 else 0.0))
	for segment in segments:
		var next := (segment + 1) % segments
		surface.add_index(bottom)
		surface.add_index(next)
		surface.add_index(segment)
		surface.add_index(top)
		surface.add_index((sections.size() - 1) * segments + segment)
		surface.add_index((sections.size() - 1) * segments + next)
	surface.generate_normals()
	var instance := MeshInstance3D.new()
	instance.mesh = surface.commit()
	instance.material_override = material
	parent.add_child(instance)
	return instance

func _build_runner() -> void:
	visual = Node3D.new()
	add_child(visual)
	var jacket := _tailored(visual, [
		[_body_y(0.98), 0.16, 0.105], [_body_y(1.08), 0.175, 0.115],
		[_body_y(1.32), 0.205, 0.12], [_body_y(1.52), 0.235, 0.125],
		[_body_y(1.60), 0.20, 0.105], [_body_y(1.64), 0.10, 0.085],
	], mat_fabric)
	jacket.name = "ContouredHoodedJacket"
	torso = _tailored(visual, [
		[_body_y(1.12), 0.177, 0.121, -0.005], [_body_y(1.34), 0.21, 0.132, -0.005],
		[_body_y(1.50), 0.225, 0.135, -0.005], [_body_y(1.55), 0.19, 0.12, -0.005],
	], mat_vest)
	torso.name = "FittedTacticalVest"
	_gear(torso)
	_box(visual, Vector3(0, _body_y(1.34), -0.139), Vector3(0.012, 0.39, 0.012), mat_suit)
	_gear(_box(visual, Vector3(0, _body_y(1.18), -0.148), Vector3(0.15, 0.10, 0.035), mat_vest))
	for x in [-0.145, 0.145]:
		_box(visual, Vector3(x, _body_y(1.46), -0.112), Vector3(0.034, 0.24, 0.025), mat_suit)
		_box(visual, Vector3(x, _body_y(1.43), 0.133), Vector3(0.034, 0.26, 0.020), mat_suit)
	_tailored(visual, [
		[_body_y(0.96), 0.158, 0.105], [_body_y(1.0), 0.165, 0.11], [_body_y(1.04), 0.16, 0.105],
	], mat_suit, 20)
	_tailored(visual, [
		[_body_y(0.84), 0.15, 0.095], [_body_y(0.94), 0.17, 0.11], [_body_y(1.02), 0.16, 0.105],
	], mat_pants, 24)
	backpack = _box(visual, Vector3(0, _body_y(1.36), 0.142), Vector3(0.19, 0.30, 0.035), mat_suit)
	backpack.name = "LowProfileIlluminatedPowerSpine"
	_gear(backpack)
	_box(visual, Vector3(0, _body_y(1.36), 0.165), Vector3(0.12, 0.24, 0.018), mat_visor)
	for x in [-0.055, 0.055]:
		_box(visual, Vector3(x, _body_y(1.36), 0.180), Vector3(0.012, 0.20, 0.012), mat_accent)
	_box(visual, Vector3(-0.11, _body_y(1.44), -0.145), Vector3(0.032, 0.018, 0.012), mat_accent)
	_sphere(visual, Vector3(0, _body_y(1.65), 0), Vector3(0.065, 0.085, 0.06), mat_skin)

	# A human-sized face sits inside a cloth hood, with only a narrow eye visor.
	head_pivot = Node3D.new()
	head_pivot.position = Vector3(0, _body_y(1.69), 0)
	visual.add_child(head_pivot)
	hood = _sphere(head_pivot, Vector3(0, HEAD_OFFSET, 0.015), Vector3(0.176, 0.2025, 0.165), mat_fabric)
	hood.name = "TailoredClothHood"
	head = _sphere(head_pivot, Vector3(0, HEAD_OFFSET - 0.01, -0.105), Vector3(HEAD_RADIUS, 0.155, 0.075), mat_skin)
	head.name = "HumanFace"
	visor = _sphere(head_pivot, Vector3(0, HEAD_OFFSET + 0.035, -0.171), Vector3(0.139, 0.042, 0.027), mat_visor)
	visor.name = "NarrowWraparoundEyeVisor"
	_sphere(head_pivot, Vector3(0, HEAD_OFFSET - 0.015, -0.184), Vector3(0.022, 0.035, 0.018), mat_skin)
	_box(head_pivot, Vector3(0, HEAD_OFFSET - 0.075, -0.178), Vector3(0.045, 0.006, 0.006), mat_suit)
	var hood_rim := TorusMesh.new()
	hood_rim.inner_radius = 0.131
	hood_rim.outer_radius = 0.159
	hood_rim.rings = 40
	hood_rim.ring_segments = 10
	var rim_instance := MeshInstance3D.new()
	rim_instance.mesh = hood_rim
	rim_instance.material_override = mat_suit
	rim_instance.rotation.x = PI * 0.5
	rim_instance.scale = Vector3(0.9, 1.0, 1.15)
	rim_instance.position = Vector3(0, HEAD_OFFSET - 0.005, -0.128)
	head_pivot.add_child(rim_instance)
	_box(head_pivot, Vector3(0, HEAD_OFFSET, 0.180), Vector3(0.015, 0.24, 0.015), mat_suit)
	for x in [-0.165, 0.165]:
		_box(head_pivot, Vector3(x, HEAD_OFFSET + 0.02, 0), Vector3(0.012, 0.04, 0.025), mat_accent)
	for x in [-0.055, 0.055]:
		_box(visual, Vector3(x, _body_y(1.52), -0.12), Vector3(0.008, 0.18, 0.008), mat_suit)

	var left_arm_parts := _limb(Vector3(-0.235, _body_y(1.53), 0), false)
	left_arm = left_arm_parts.pivot
	left_elbow = left_arm_parts.lower
	var right_arm_parts := _limb(Vector3(0.235, _body_y(1.53), 0), false)
	right_arm = right_arm_parts.pivot
	right_elbow = right_arm_parts.lower
	var left_leg_parts := _limb(Vector3(-0.105, _body_y(0.96), 0), true)
	left_leg = left_leg_parts.pivot
	left_knee = left_leg_parts.lower
	var right_leg_parts := _limb(Vector3(0.105, _body_y(0.96), 0), true)
	right_leg = right_leg_parts.pivot
	right_knee = right_leg_parts.lower

	_build_character_lights()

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
	ring_mat.albedo_color = Color(1.0, 0.23, 0.08, HALO_OPACITY)
	ring_mat.emission_enabled = true
	ring_mat.emission = Color("ff6a32")
	ring_mat.emission_energy_multiplier = 2.4
	ring_mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	ring_mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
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
	powerup_ring_mat.albedo_color = Color(0.35, 0.87, 1.0, HALO_OPACITY)
	powerup_ring_mat.emission_enabled = true
	powerup_ring_mat.emission = Color("59ddff")
	powerup_ring_mat.emission_energy_multiplier = 2.2
	powerup_ring_mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	powerup_ring_mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	powerup_ring.material_override = powerup_ring_mat
	powerup_ring.position.y = 0.18
	powerup_ring.visible = false
	add_child(powerup_ring)
	_build_trail()
	_build_recovery_glyphs()

const TEXTURE_SLOTS := ["albedo_texture", "metallic_texture", "roughness_texture", "normal_texture", "ao_texture", "emission_texture"]



## The GLB artwork decodes to 24-bit RGB images, which Metal (via
## MoltenVK on iOS/macOS) cannot sample — there is no R8G8B8 pixel
## format — so the renderer substitutes a white texture and the models
## came out plain white even though every texture was bound. Rebind
## each model texture as an RGBA8 ImageTexture (with the mipmaps the
## embedded import omits) so it uploads on every GPU. Pixel data is
## copied verbatim; only the container format changes.
func _sanitize_texture(texture: Texture2D, cache: Dictionary) -> Texture2D:
	if texture == null:
		return null
	var key := texture.get_instance_id()
	if cache.has(key):
		return cache[key]
	var result := texture
	var image := texture.get_image()
	if image != null and not image.is_empty() and (image.get_format() == Image.FORMAT_RGB8 or not image.has_mipmaps()):
		var converted := image.duplicate() as Image
		if converted.get_format() == Image.FORMAT_RGB8:
			converted.convert(Image.FORMAT_RGBA8)
		if not converted.has_mipmaps():
			converted.generate_mipmaps()
		result = ImageTexture.create_from_image(converted)
	cache[key] = result
	return result

func _sanitize_material_textures(material: StandardMaterial3D, cache: Dictionary) -> void:
	for slot in TEXTURE_SLOTS:
		var texture: Texture2D = material.get(slot)
		if texture != null:
			material.set(slot, _sanitize_texture(texture, cache))

func _build_imported_runner() -> bool:
	_restore_slide_pose()
	var entry := GameConfig.character(character_id)
	var candidates := [
		{"path": "res://" + str(entry.model), "authored": true},
		{"path": "res://assets/models/cyberpunk_runner.glb", "authored": false},
	]
	var selected_model: Node3D = null
	for candidate in candidates:
		var asset_path: String = candidate.path
		if not ResourceLoader.exists(asset_path):
			continue
		var packed := load(asset_path) as PackedScene
		if packed == null:
			continue
		var candidate_model := packed.instantiate()
		var candidate_players := candidate_model.find_children("*", "AnimationPlayer", true, false)
		var valid := not candidate_players.is_empty()
		if valid:
			var candidate_player := candidate_players[0] as AnimationPlayer
			for clip in ["Idle", "Run", "Jump", "SlideLeft", "SlideRight"]:
				valid = valid and candidate_player.has_animation(clip)
			valid = valid and not candidate_model.find_children("*", "Skeleton3D", true, false).is_empty()
		if valid:
			selected_model = candidate_model
			animation_player = candidate_players[0]
			asset_name = asset_path.get_file()
			authored_animation = candidate.authored
			break
		candidate_model.free()
	if selected_model == null:
		return false
	# Keep the procedural rig as a hidden pose driver and fallback, exactly as
	# in the WebGL edition. Only the imported character is rendered.
	if procedural_root == null:
		procedural_root = Node3D.new()
		procedural_root.name = "HiddenProceduralAnimationDriver"
		var old_children := visual.get_children()
		visual.add_child(procedural_root)
		for child in old_children:
			child.reparent(procedural_root, false)
		procedural_root.hide()
	if is_instance_valid(model):
		model.free()
	mesh_arrays.clear()
	model_triangles = 0
	skinned_mesh_count = 0
	skeleton_bone_count = 0
	character_id = entry.id if asset_name == str(entry.model).get_file() else "operative"

	model = selected_model
	model.name = "CyberpunkOperative_CC_BY_4d_Bob"
	visual.add_child(model)
	model_meshes.clear()
	# Share converted maps only while binding this model. Its materials own
	# the results, so unloading the model also releases its GPU textures.
	var texture_cache := {}
	for node in model.find_children("*", "MeshInstance3D", true, false):
		if node is MeshInstance3D:
			node.layers = int(GameConfig.data().character_lighting.layer_mask)
			model_meshes.append(node)
			mesh_arrays[node.get_instance_id()] = node.mesh.surface_get_arrays(0)
			var arrays: Array = mesh_arrays[node.get_instance_id()]
			var indices = arrays[Mesh.ARRAY_INDEX]
			model_triangles += (indices.size() if indices != null else arrays[Mesh.ARRAY_VERTEX].size()) / 3
			if node.skin != null:
				skinned_mesh_count += 1
			for surface in node.mesh.get_surface_count():
				var material := node.get_active_material(surface) as StandardMaterial3D
				if material != null:
					_sanitize_material_textures(material, texture_cache)
					# The renderer already corrects winding for a reflected
					# instance. Double-sided shading additionally flips the
					# visible normals in the left-lane reflection, making
					# Yiqi and the bot catch blue rim light instead of their
					# normal key light. Back-face culling keeps their outward
					# normals correct in both lanes; keep the authored assets.
					material.cull_mode = BaseMaterial3D.CULL_BACK
					material.roughness = maxf(0.9, material.roughness)
					material.metallic = minf(0.45, material.metallic)
					# Emission stays exactly as authored in the GLB.
					# An earlier emission-from-albedo override (white
					# emission sampled from the albedo at 0.48) rendered
					# the human characters flat white on device — the
					# build-29 diagnostic proved it: with the override
					# disabled the operative textured correctly, while
					# the robot (whose authored emissive map carried
					# its look) had masked the same wash. The web
					# edition uses the authored materials too.
	var skeletons := model.find_children("*", "Skeleton3D", true, false)
	if not skeletons.is_empty():
		skeleton = skeletons[0]
		skeleton_bone_count = skeleton.get_bone_count()
	_cache_slide_rest()
	animation_player.playback_process_mode = AnimationPlayer.ANIMATION_PROCESS_MANUAL
	for clip in ["Idle", "Run"]:
		animation_player.get_animation(clip).loop_mode = Animation.LOOP_LINEAR
	imported = true
	_attach_menu_idle()
	animation_name = ""
	_play_imported_animation("MenuIdle" if animation_player.has_animation("MenuIdle") else "Idle", 0.0)
	animation_player.advance(0.0)

	# Normalize the menu pose, as in the web edition, rather than a different source
	# A-pose. Gameplay then supplies travel while authored feet stay grounded.
	# Sampled skin points are global; normalize in visual-local space so the
	# runner's world z=4 offset is not baked into the model transform twice.
	var initial_bounds := _imported_bounds(true)
	var initial_size := initial_bounds.size
	var initial_center := initial_bounds.get_center()
	model_scale = RUNNER_HEIGHT / initial_size.y
	model.scale = Vector3.ONE * model_scale
	model.position = Vector3(-initial_center.x, -initial_bounds.position.y, -initial_center.z) * model_scale
	# Uniform scaling preserves the bounds measured above; do not skin every
	# vertex a second time before the first frame can be presented on iOS.
	model_height = initial_size.y * model_scale

	head = model.find_child("CPD_Head_CPD_0", true, false) as MeshInstance3D
	torso = model.find_child("CPD_Body_CPD_0", true, false) as MeshInstance3D
	hood = model.find_child("CPD_Hood_CPP_0", true, false) as MeshInstance3D
	visor = model.find_child("CPD_Glasses_CPP_Glasses_0", true, false) as MeshInstance3D
	backpack = model.find_child("CPD_Hat_CPP_0", true, false) as MeshInstance3D
	var arm_mesh := model.find_child("CPD_Arm_CPP_0", true, false) as MeshInstance3D
	var mask := model.find_child("CPD_Mask_CPD_0", true, false) as MeshInstance3D
	gear_panels.clear()
	for part in [torso, arm_mesh, mask, backpack]:
		if part != null:
			gear_panels.append(part)
	return true

func set_character(id: String) -> bool:
	var entry := GameConfig.character(id)
	if imported and entry.id == character_id:
		return true
	var previous_id := character_id
	character_id = entry.id
	if not _build_imported_runner():
		character_id = previous_id
		return false
	set_menu_presentation(menu_presentation)
	return imported and character_id == entry.id

func _normalized_bone_name(value: String) -> String:
	var result := ""
	for letter in value.to_lower():
		if letter in "abcdefghijklmnopqrstuvwxyz0123456789":
			result += letter
	return result

func _attach_menu_idle() -> void:
	# The animation-only GLBs carry transform tracks on ordinary nodes in
	# the character's node hierarchy (the same clips drive the web menu,
	# where three.js applies them to like-named bone nodes directly).
	# Pasting those node-local rotations onto Skeleton3D bones verbatim
	# is wrong: a bone's local frame is not its namesake node's frame.
	# The robot's frames happen to coincide, so only it idled; the two
	# human rigs stayed in their T-shaped bind pose. Retarget in world
	# space instead: evaluate the source clip's global bone rotations,
	# then solve each bone's local rotation top-down in skeleton space.
	# One constant alignment, measured between the two hierarchies at
	# rest, carries the source frame onto the skeleton frame, so the
	# rest pose maps to itself exactly on every rig.
	if animation_player.has_animation("MenuIdle"):
		return
	var entry := GameConfig.character(character_id)
	var packed := load("res://" + str(entry.menu_idle)) as PackedScene
	if packed == null or skeleton == null:
		return
	var source := packed.instantiate()
	var players := source.find_children("*", "AnimationPlayer", true, false)
	if players.is_empty() or not players[0].has_animation("MenuIdle"):
		source.free()
		return
	var source_clip: Animation = players[0].get_animation("MenuIdle")

	# Source nodes in parent-first order, with rest locals and tracks.
	var nodes: Array = []
	var node_by_name := {}
	var stack: Array = [source]
	while not stack.is_empty():
		var node := stack.pop_back() as Node
		if node is Node3D:
			var node_3d := node as Node3D
			var record := {
				"node": node_3d,
				"name": node_3d.name,
				"parent": null,
				"rest_local": node_3d.transform.basis.orthonormalized().get_rotation_quaternion(),
				"rest_position": node_3d.position,
				"rotation_track": -1,
				"position_track": -1,
				"global_rest": Quaternion.IDENTITY,
				"bone": -1,
			}
			var parent := node_3d.get_parent()
			while parent != null and not node_by_name.has(parent.get_instance_id()):
				parent = parent.get_parent()
			if parent != null:
				record.parent = node_by_name[parent.get_instance_id()]
			nodes.append(record)
			node_by_name[node_3d.get_instance_id()] = record
			if not node_by_name.has("name:" + node_3d.name):
				node_by_name["name:" + node_3d.name] = record
		for child in node.get_children():
			stack.append(child)
	for record in nodes:
		if record.parent != null:
			record.global_rest = (record.parent.global_rest as Quaternion) * record.rest_local
		else:
			record.global_rest = record.rest_local
	for track in source_clip.get_track_count():
		var path := source_clip.track_get_path(track)
		var record = node_by_name.get("name:" + str(path.get_name(path.get_name_count() - 1)))
		if record == null:
			continue
		if source_clip.track_get_type(track) == Animation.TYPE_ROTATION_3D:
			record.rotation_track = track
		elif source_clip.track_get_type(track) == Animation.TYPE_POSITION_3D:
			record.position_track = track

	# Name-match nodes onto skeleton bones, as before.
	for record in nodes:
		for index in skeleton.get_bone_count():
			if _normalized_bone_name(skeleton.get_bone_name(index)) == _normalized_bone_name(record.name):
				record.bone = index
				break
	var mapped: Array = nodes.filter(func(record): return record.bone >= 0 and record.rotation_track >= 0)
	if mapped.is_empty():
		source.free()
		return

	# Frame alignment from the highest mapped bone (closest to the root).
	var reference = mapped[0]
	for record in mapped:
		var depth := 0
		var cursor = record.parent
		while cursor != null:
			depth += 1
			cursor = cursor.parent
		record["depth"] = depth
		if depth < int(reference.get("depth", 1 << 30)):
			reference = record
	var alignment := skeleton.get_bone_global_rest(reference.bone).basis.orthonormalized().get_rotation_quaternion() \
		* (reference.global_rest as Quaternion).inverse()

	# Bones in parent-first order for the top-down local solve.
	var bone_order: Array = []
	for index in skeleton.get_bone_count():
		bone_order.append(index)
	bone_order.sort_custom(func(a: int, b: int) -> bool:
		var depth_a := 0
		var parent_a := skeleton.get_bone_parent(a)
		while parent_a >= 0:
			depth_a += 1
			parent_a = skeleton.get_bone_parent(parent_a)
		var depth_b := 0
		var parent_b := skeleton.get_bone_parent(b)
		while parent_b >= 0:
			depth_b += 1
			parent_b = skeleton.get_bone_parent(parent_b)
		return depth_a < depth_b)

	var skeleton_path := animation_player.get_node(animation_player.root_node).get_path_to(skeleton)
	var clip := Animation.new()
	clip.length = source_clip.length
	clip.loop_mode = Animation.LOOP_LINEAR
	var rotation_tracks := {}
	var position_tracks := {}
	for record in mapped:
		var track := clip.add_track(Animation.TYPE_ROTATION_3D)
		clip.track_set_path(track, NodePath(str(skeleton_path) + ":" + skeleton.get_bone_name(record.bone)))
		rotation_tracks[record.bone] = track
		if record.position_track >= 0:
			var position_track := clip.add_track(Animation.TYPE_POSITION_3D)
			clip.track_set_path(position_track, NodePath(str(skeleton_path) + ":" + skeleton.get_bone_name(record.bone)))
			position_tracks[record.bone] = position_track

	# Resample: the bakes are 30 fps keyframe streams, so sample at 30 fps.
	var frame_count := maxi(2, int(ceil(source_clip.length * 30.0)) + 1)
	for frame in frame_count:
		var time := minf(float(frame) / 30.0, source_clip.length)
		var node_globals := {}
		for record in nodes:
			var local: Quaternion = record.rest_local
			if record.rotation_track >= 0:
				local = source_clip.rotation_track_interpolate(record.rotation_track, time)
			node_globals[record.node.get_instance_id()] = local if record.parent == null \
				else (node_globals[record.parent.node.get_instance_id()] as Quaternion) * local
		var bone_globals := {}
		for index in bone_order:
			var parent := skeleton.get_bone_parent(index)
			var parent_global: Quaternion = bone_globals.get(parent, Quaternion.IDENTITY)
			var record = null
			for candidate in mapped:
				if candidate.bone == index:
					record = candidate
					break
			if record != null:
				bone_globals[index] = alignment * (node_globals[record.node.get_instance_id()] as Quaternion)
				var local_rotation: Quaternion = bone_globals[index] if parent < 0 \
					else parent_global.inverse() * bone_globals[index]
				clip.rotation_track_insert_key(rotation_tracks[index], time, local_rotation)
				if position_tracks.has(index):
					var animated_position: Vector3 = source_clip.position_track_interpolate(record.position_track, time)
					var rest_position: Vector3 = skeleton.get_bone_rest(index).origin
					clip.position_track_insert_key(position_tracks[index], time,
						rest_position + (animated_position - (record.rest_position as Vector3)))
			elif parent >= 0:
				bone_globals[index] = parent_global * skeleton.get_bone_rest(index).basis.orthonormalized().get_rotation_quaternion()
			else:
				bone_globals[index] = skeleton.get_bone_global_rest(index).basis.orthonormalized().get_rotation_quaternion()

	# PackedScene instances share animation resources. Keep a private library
	# so selecting a character repeatedly never mutates the cached import.
	var library := animation_player.get_animation_library("").duplicate() as AnimationLibrary
	animation_player.remove_animation_library("")
	animation_player.add_animation_library("", library)
	library.add_animation("MenuIdle", clip)
	source.free()

func set_menu_presentation(on: bool) -> void:
	menu_presentation = on
	if on:
		menu_yaw = PI
		visual.rotation.y = menu_yaw
		if imported and animation_player.has_animation("MenuIdle"):
			_play_imported_animation("MenuIdle", 0.0)
			animation_player.advance(0.0)

func _skin_world_point(source: MeshInstance3D, vertex_index: int) -> Vector3:
	# All model meshes are cached by _build_imported_runner. Dictionary.get's
	# default argument is evaluated even on a cache hit: putting
	# surface_get_arrays() there reads the entire mesh back from the renderer
	# for EVERY vertex, blocking startup especially with Vulkan/MoltenVK.
	var arrays: Array = mesh_arrays[source.get_instance_id()]
	var vertices: PackedVector3Array = arrays[Mesh.ARRAY_VERTEX]
	var point := vertices[vertex_index]
	if source.skin == null:
		return source.to_global(point)
	var skin_skeleton := source.get_node_or_null(source.skeleton) as Skeleton3D
	if skin_skeleton == null:
		return source.to_global(point)
	var bone_indices = arrays[Mesh.ARRAY_BONES]
	var bone_weights = arrays[Mesh.ARRAY_WEIGHTS]
	if bone_indices == null or bone_weights == null:
		return source.to_global(point)
	var skinned := Vector3.ZERO
	for influence in 4:
		var weight := float(bone_weights[vertex_index * 4 + influence])
		if weight <= 0.0:
			continue
		var bind_index := int(bone_indices[vertex_index * 4 + influence])
		var bone_index := source.skin.get_bind_bone(bind_index)
		if bone_index < 0:
			bone_index = skin_skeleton.find_bone(source.skin.get_bind_name(bind_index))
		if bone_index < 0:
			continue
		var skin_transform := skin_skeleton.get_bone_global_pose(bone_index) * source.skin.get_bind_pose(bind_index)
		skinned += (skin_transform * point) * weight
	return source.to_global(skinned)

func _imported_bounds(local_to_visual: bool = false) -> AABB:
	# Rigid accessories are bone attachments, updated later in the scene frame.
	# Sync them before measuring a manually evaluated pose during startup/tests.
	for attachment in model.find_children("*", "BoneAttachment3D", true, false):
		attachment.on_skeleton_update()
	var minimum := Vector3(INF, INF, INF)
	var maximum := Vector3(-INF, -INF, -INF)
	for source in model_meshes:
		var arrays: Array = mesh_arrays[source.get_instance_id()]
		var vertices: PackedVector3Array = arrays[Mesh.ARRAY_VERTEX]
		for index in vertices.size():
			var world_point := _skin_world_point(source, index)
			var point := visual.to_local(world_point) if local_to_visual else world_point
			minimum = minimum.min(point)
			maximum = maximum.max(point)
	return AABB(minimum, maximum - minimum)

func _play_imported_animation(clip: String, fade: float = 0.1) -> void:
	if not imported or animation_name == clip:
		return
	animation_player.play(clip, fade)
	animation_name = clip

func _slide_bone_role(value: String) -> String:
	var result := ""
	for letter in value.to_lower():
		if letter in "abcdefghijklmnopqrstuvwxyz":
			result += letter
	return result.trim_prefix("mixamorig")

func _cache_slide_rest() -> void:
	_slide_rest.clear()
	_slide_pairs.clear()
	_slide_source.clear()
	if skeleton == null:
		return
	var names := {}
	for bone in skeleton.get_bone_count():
		names[_slide_bone_role(skeleton.get_bone_name(bone))] = bone
		_slide_rest.append(skeleton.get_bone_global_rest(bone))
	for bone in skeleton.get_bone_count():
		var role := _slide_bone_role(skeleton.get_bone_name(bone))
		var partner := role
		if role.begins_with("left"):
			partner = "right" + role.trim_prefix("left")
		elif role.begins_with("right"):
			partner = "left" + role.trim_prefix("right")
		elif role.begins_with("l"):
			partner = "r" + role.substr(1)
		elif role.begins_with("r"):
			partner = "l" + role.substr(1)
		_slide_pairs.append(int(names.get(partner, bone)))

func _restore_slide_pose() -> void:
	if is_instance_valid(skeleton):
		for bone in _slide_source.size():
			var pose := _slide_source[bone]
			skeleton.set_bone_pose_position(bone, pose.origin)
			skeleton.set_bone_pose_rotation(bone, pose.basis.get_rotation_quaternion())
			skeleton.set_bone_pose_scale(bone, pose.basis.get_scale())
	_slide_source.clear()

func _reflect_slide_pose() -> void:
	var posed: Array[Transform3D] = []
	for bone in skeleton.get_bone_count():
		posed.append(skeleton.get_bone_global_pose(bone))
		_slide_source.append(skeleton.get_bone_pose(bone))
	# Reflect in character space, then align each partner's rest frame. The
	# imported rigs use different joint axes, so negating local quaternions
	# directly would twist limbs. The rendered model keeps its lane reflection.
	var to_visual := visual.global_transform.affine_inverse() * skeleton.global_transform
	var reflection := to_visual.affine_inverse() * Transform3D(Basis.from_scale(Vector3(-1, 1, 1)), Vector3.ZERO) * to_visual
	var desired: Array[Transform3D] = []
	for bone in skeleton.get_bone_count():
		var partner := _slide_pairs[bone]
		desired.append(reflection * posed[partner] * _slide_rest[partner].affine_inverse() * reflection * _slide_rest[bone])
	for bone in skeleton.get_bone_count():
		var parent := skeleton.get_bone_parent(bone)
		# Godot bone poses are full parent-local transforms, including the rest
		# translation; applying the inverse rest here collapses the legs.
		var pose := desired[parent].affine_inverse() * desired[bone] if parent >= 0 else desired[bone]
		var partner := _slide_pairs[bone]
		var source_parent := skeleton.get_bone_parent(partner)
		var parent_rest := _slide_rest[parent].basis if parent >= 0 else Basis.IDENTITY
		var source_parent_rest := _slide_rest[source_parent].basis if source_parent >= 0 else Basis.IDENTITY
		var translation := _slide_source[partner].origin - skeleton.get_bone_rest(partner).origin
		# Keep each limb's own rest length. Mirroring absolute joint positions
		# pulls asymmetric rigs apart at the shoulders, wrists and ankles.
		pose.origin = skeleton.get_bone_rest(bone).origin + parent_rest.inverse() * reflection.basis * source_parent_rest * translation
		skeleton.set_bone_pose_position(bone, pose.origin)
		skeleton.set_bone_pose_rotation(bone, pose.basis.get_rotation_quaternion())
		skeleton.set_bone_pose_scale(bone, pose.basis.get_scale())

func _update_imported_animation(delta: float, speed: float, sliding: bool, airborne: bool, running: bool) -> void:
	if not imported:
		return
	_restore_slide_pose()
	# Both lanes use the same baked clip. Correct its pose per character below;
	# the model keeps its normal lane reflection throughout the slide.
	var in_menu_pose := animation_player.has_animation("MenuIdle") and (menu_presentation or absf(menu_yaw) > 1.35)
	var clip := "SlideRight" if sliding else "Jump" if airborne else "MenuIdle" if in_menu_pose else "Run" if running else "Idle"
	if restart_slide_clip and clip == "SlideRight":
		# A fresh slide always plays from the top of the accepted clip. Both lanes
		# share this clip, so it has to be stopped explicitly; otherwise it would
		# keep running from wherever the previous slide left it.
		restart_slide_clip = false
		animation_player.stop()
		animation_name = ""
	_play_imported_animation(clip)
	if clip == "Run":
		animation_player.speed_scale = (7.5 + speed * 0.12) * animation_player.get_animation("Run").length / TAU
	elif authored_animation and clip == "SlideRight":
		animation_player.speed_scale = animation_player.get_animation(clip).length / SLIDE_DURATION
	else:
		animation_player.speed_scale = 1.0
	animation_player.advance(delta)
	if sliding and int(GameConfig.character(character_id).get("slide_pose_mirror", 1)) == -1:
		_reflect_slide_pose()

func _find_bone(bone_name: String) -> int:
	if skeleton == null:
		return -1
	var exact := skeleton.find_bone(bone_name)
	if exact >= 0:
		return exact
	var roles := {"head_05": ["head"], "hips_00": ["hips"], "spine3_03": ["spine3", "spine2", "spine1", "spine"], "l foot_049": ["leftfoot"], "r foot_053": ["rightfoot"]}
	for role in roles.get(bone_name, [_normalized_bone_name(bone_name)]):
		for index in skeleton.get_bone_count():
			var name := _normalized_bone_name(skeleton.get_bone_name(index))
			if str(role) in name and not "end" in name:
				return index
	return -1

func head_world_position() -> Vector3:
	return bone_world_position("head_05")

func magnet_target() -> Vector3:
	if imported and _find_bone("spine3_03") >= 0:
		return bone_world_position("spine3_03")
	return global_position + Vector3(0.0, 1.1, 0.0)

func bone_world_position(bone_name: String) -> Vector3:
	var index := _find_bone(bone_name) if imported else -1
	if index >= 0:
		return skeleton.to_global(skeleton.get_bone_global_pose(index).origin)
	return head.global_position if head != null else global_position + Vector3.UP * RUNNER_HEIGHT

# Mirrors the WebGL slide checks: the authored slide must sit on the lane floor
# and travel feet-first down the course. A clip that loses its hips crouch floats
# roughly 0.85 above the lane, and a sideways slide twists into the wrong lane,
# so both are asserted.
func slide_contract_issues() -> Array:
	var issues: Array = []
	if not imported:
		return issues
	var bounds := _imported_bounds(true)
	var hips := bone_world_position("hips_00")
	var feet := (bone_world_position("l foot_049") + bone_world_position("r foot_053")) * 0.5
	var to_feet := feet - hips
	# Bounds are already visual-local, so do not subtract the world support
	# height twice. Match the web's authored-pose limits (browser.mjs).
	if bounds.position.y < -0.3 or bounds.position.y > 0.12:
		issues.append("slide leaves the lane floor: %.3f" % bounds.position.y)
	# The robot's rigid helmet/antenna extends slightly beyond the human
	# silhouette even with the same grounded, feet-forward slide.
	var top_limit := 1.95 if character_id == "police-bot" else 1.9
	if bounds.position.y + bounds.size.y > top_limit:
		issues.append("slide silhouette is too tall: %.3f" % (bounds.position.y + bounds.size.y))
	# Course forward is -Z: the legs must lead down the course, not sideways.
	if to_feet.z > -0.35:
		issues.append("slide does not lead feet-first down the course: %.3f" % to_feet.z)
	if absf(to_feet.x) >= absf(to_feet.z):
		issues.append("slide twists sideways into another lane: %.3f" % to_feet.x)
	return issues

static func jump_height_at(time: float, velocity: float = JUMP_VELOCITY) -> float:
	return velocity * time - 0.5 * GRAVITY * time * time

static func step_vertical(y: float, velocity: float, is_grounded: bool, delta: float, support_height: float = 0.0) -> Dictionary:
	var previous_y := y
	var has_support := support_height > -1000.0
	if is_grounded:
		if not has_support or absf(support_height - y) > 0.6:
			is_grounded = false
		else:
			y = support_height
			velocity = 0.0
	var did_land := false
	if not is_grounded:
		velocity -= GRAVITY * delta
		y += velocity * delta
		if velocity <= 0.0 and has_support and previous_y >= support_height - 0.02 and y <= support_height:
			y = support_height
			velocity = 0.0
			is_grounded = true
			did_land = true
	# The causeway is solid at y=0. A body already slightly below it (for
	# example at a terrain/turn handoff) must not miss the crossing test above
	# forever. Missing support still permits the explicit no-floor test case.
	if has_support and y < 0.0:
		y = 0.0
		velocity = maxf(0.0, velocity)
		is_grounded = velocity == 0.0
		did_land = is_grounded
	return {"y": y, "velocity": velocity, "grounded": is_grounded, "landed": did_land}

func _body_y(value: float) -> float:
	return value * BODY_SCALE

func _limb(pivot_pos: Vector3, leg: bool) -> Dictionary:
	var pivot := Node3D.new()
	pivot.position = pivot_pos
	visual.add_child(pivot)
	var upper_length := (0.44 if leg else 0.32) * BODY_SCALE
	var lower_length := (0.44 if leg else 0.30) * BODY_SCALE
	var upper_mat := mat_pants if leg else mat_fabric
	if leg:
		_tailored(pivot, [
			[-upper_length, 0.058, 0.065], [-upper_length * 0.78, 0.075, 0.078],
			[-upper_length * 0.35, 0.098, 0.088], [-upper_length * 0.08, 0.09, 0.082], [0.0, 0.082, 0.078],
		], upper_mat, 20)
	else:
		_tailored(pivot, [
			[-upper_length, 0.043, 0.045], [-upper_length * 0.75, 0.05, 0.052],
			[-upper_length * 0.3, 0.066, 0.06], [0.0, 0.070, 0.063],
		], upper_mat, 20)
	_sphere(pivot, Vector3(0, -0.01, 0), Vector3(0.085, 0.075, 0.08) if leg else Vector3(0.072, 0.07, 0.065), upper_mat)
	var side := signf(pivot_pos.x)
	_box(pivot, Vector3(side * (0.072 if leg else 0.052), -upper_length * 0.48, 0), Vector3(0.008, upper_length * 0.55, 0.012), mat_vest)

	var lower_pivot := Node3D.new()
	lower_pivot.position.y = -upper_length
	lower_pivot.rotation.x = -0.08 if leg else 0.65
	pivot.add_child(lower_pivot)
	if leg:
		_tailored(lower_pivot, [
			[-lower_length, 0.048, 0.052], [-lower_length * 0.55, 0.068, 0.065], [0.0, 0.058, 0.060],
		], upper_mat, 20)
	else:
		_tailored(lower_pivot, [
			[-lower_length, 0.032, 0.034], [-lower_length * 0.52, 0.05, 0.045], [0.0, 0.047, 0.045],
		], upper_mat, 20)
	_sphere(lower_pivot, Vector3.ZERO, Vector3(0.059, 0.055, 0.06) if leg else Vector3(0.047, 0.045, 0.045), upper_mat)
	if leg:
		var foot := _sphere(lower_pivot, Vector3(0, -lower_length - 0.025, -0.07), Vector3(0.073, 0.06, 0.155), mat_suit)
		foot.name = "ContouredRunningShoe"
		_box(lower_pivot, Vector3(0, -lower_length - 0.075, -0.075), Vector3(0.15, 0.025, 0.31), mat_sole)
		_sphere(lower_pivot, Vector3(0, -lower_length - 0.02, -0.17), Vector3(0.074, 0.04, 0.07), mat_fabric)
		for z in [-0.12, -0.08, -0.04]:
			_box(lower_pivot, Vector3(0, -lower_length + 0.025, z), Vector3(0.08, 0.008, 0.012), mat_sole)
		_box(lower_pivot, Vector3(0, -lower_length - 0.01, 0.083), Vector3(0.07, 0.025, 0.012), mat_accent)
		pivot.set_meta("boot", foot)
	else:
		var glove := _sphere(lower_pivot, Vector3(0, -lower_length - 0.035, 0), Vector3(0.048, 0.065, 0.033), mat_suit)
		glove.name = "ArticulatedTacticalGlove"
		for x in [-0.027, -0.009, 0.009, 0.027]:
			_capsule(lower_pivot, Vector3(x, -lower_length - 0.095, -0.005), 0.008, 0.041, mat_suit)
		var thumb := _capsule(lower_pivot, Vector3(side * 0.05, -lower_length - 0.04, -0.005), 0.01, 0.05, mat_suit)
		thumb.rotation.z = side * 0.65
		_box(lower_pivot, Vector3(0, -lower_length + 0.005, 0.036), Vector3(0.04, 0.012, 0.008), mat_accent)
		pivot.set_meta("glove", glove)
	return {"pivot": pivot, "lower": lower_pivot}

func _build_trail() -> void:
	trail = GPUParticles3D.new()
	trail.amount = 32
	trail.lifetime = 0.7
	trail.local_coords = false
	# Particles kick up from the feet, not the waist: emitter at
	# ground level just behind the heels, spread across both boots.
	trail.position = Vector3(0, 0.07, 0.28)
	var particle_mat := ParticleProcessMaterial.new()
	particle_mat.emission_shape = ParticleProcessMaterial.EMISSION_SHAPE_BOX
	particle_mat.emission_box_extents = Vector3(0.26, 0.04, 0.1)
	particle_mat.direction = Vector3(0, 0.1, 1)
	particle_mat.spread = 18.0
	particle_mat.initial_velocity_min = 1.0
	particle_mat.initial_velocity_max = 2.8
	particle_mat.gravity = Vector3.ZERO
	particle_mat.scale_min = 0.02
	particle_mat.scale_max = 0.05
	particle_mat.color = Color("338fff")
	trail.process_material = particle_mat
	var quad := QuadMesh.new()
	quad.size = Vector2(0.07, 0.07)
	# Glyph motes, not squares: the SIGNAL glyph sheet (same artwork
	# as the web edition's glyph language) on a billboarded quad.
	# The sheet is recoloured to white line art so the state tints
	# (blue/cyan/amber) multiply true, and the UV is cropped to the
	# central glyph, dropping the corner frame brackets.
	var glyph := _tintable_glyph_texture(0)
	trail_mat = StandardMaterial3D.new()
	trail_mat.albedo_texture = glyph
	trail_mat.albedo_color = Color("63b7ff")
	trail_mat.emission_enabled = true
	trail_mat.emission_texture = glyph
	trail_mat.emission = Color("2387ff")
	trail_mat.emission_energy_multiplier = 2.5
	trail_mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	trail_mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	trail_mat.billboard_mode = BaseMaterial3D.BILLBOARD_ENABLED
	trail_mat.depth_draw_mode = BaseMaterial3D.DEPTH_DRAW_DISABLED
	trail_mat.uv1_scale = Vector3(0.62, 0.62, 1.0)
	trail_mat.uv1_offset = Vector3(0.19, 0.19, 0.0)
	quad.material = trail_mat
	trail.draw_pass_1 = quad
	add_child(trail)

func _tintable_glyph_texture(index: int) -> Texture2D:
	var source := load("res://assets/glyphs/signal_%02d.png" % index) as Texture2D
	var image := source.get_image()
	image.convert(Image.FORMAT_RGBA8)
	for y in image.get_height():
		for x in image.get_width():
			var pixel := image.get_pixel(x, y)
			if pixel.a > 0.0:
				image.set_pixel(x, y, Color(1.0, 1.0, 1.0, pixel.a))
	return ImageTexture.create_from_image(image)

func _build_recovery_glyphs() -> void:
	# Use the same original SIGNAL//18 artwork as the rain, never a fallback font.
	for i in 10:
		var glyph := Sprite3D.new()
		glyph.texture = load("res://assets/glyphs/signal_%02d.png" % i)
		glyph.pixel_size = 0.0024
		glyph.billboard = BaseMaterial3D.BILLBOARD_ENABLED
		glyph.no_depth_test = true
		glyph.render_priority = 6
		glyph.modulate = Color(1.0, 1.0, 1.0, 0.0)
		glyph.visible = false
		add_child(glyph)
		recovery_glyphs.append({"node": glyph, "phase": float(i) / 10.0, "angle": float(i) * 2.4})

func update_recovery_glyphs(delta: float, active: bool, reduced_motion: bool) -> void:
	if not active:
		recovery_time = 0.0
		for data in recovery_glyphs:
			data.node.visible = false
		return
	recovery_time += delta
	for data in recovery_glyphs:
		var glyph: Sprite3D = data.node
		var phase: float = float(data.phase) if reduced_motion else fposmod(recovery_time * 0.5 + float(data.phase), 1.0)
		var angle: float = float(data.angle) + (0.0 if reduced_motion else recovery_time * 0.35)
		glyph.visible = true
		glyph.position = Vector3(sin(angle) * 0.48, 0.55 + phase * 2.9, 0.2 + cos(angle) * 0.3)
		glyph.modulate = Color(1.0, 1.0, 1.0, 0.55 if reduced_motion else sin(phase * PI) * 0.72)

func visible_recovery_glyph_count() -> int:
	var count := 0
	for data in recovery_glyphs:
		if data.node.visible and data.node.modulate.a > 0.05:
			count += 1
	return count

func update_powerup_effects(delta: float, magnet_active: bool, boost_active: bool, reduced_motion: bool) -> void:
	powerup_ring.visible = magnet_active or boost_active
	var particle_material := trail.process_material as ParticleProcessMaterial
	particle_material.color = Color("ffbd59") if boost_active else (Color("59ddff") if magnet_active else Color("338fff"))
	if trail_mat != null:
		var tint := Color("ffbd59") if boost_active else (Color("59ddff") if magnet_active else Color("338fff"))
		trail_mat.albedo_color = tint.lightened(0.3)
		trail_mat.emission = tint
	trail.amount = 64 if boost_active else 32
	if not powerup_ring.visible:
		powerup_time = 0.0
		powerup_ring_mat.albedo_color = Color(0.35, 0.87, 1.0, HALO_OPACITY)
		powerup_ring_mat.emission = Color("59ddff")
		powerup_ring.scale = Vector3.ONE
		return
	powerup_time += delta
	var tint := Color("ffbd59") if boost_active else Color("59ddff")
	powerup_ring_mat.albedo_color = Color(tint, 0.72)
	powerup_ring_mat.emission = tint
	powerup_ring.scale = Vector3.ONE if reduced_motion else Vector3.ONE * (1.0 + sin(powerup_time * (12.0 if boost_active else 6.0)) * 0.09)
	if not reduced_motion:
		powerup_ring.rotation.y += delta * (3.2 if boost_active else 1.4)

func _gear(mesh_instance: MeshInstance3D) -> MeshInstance3D:
	gear_panels.append(mesh_instance)
	return mesh_instance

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
	shatter_floor = 0.0
	shatter_root.visible = false

func shatter(reduced_motion: bool = false, floor_y: float = 0.0) -> void:
	clear_shatter()
	shatter_floor = floor_y
	var sources: Array[MeshInstance3D] = []
	var source_root: Node3D = model if imported else visual
	for node in source_root.find_children("*", "MeshInstance3D", true, false):
		if node is MeshInstance3D:
			sources.append(node)
	# Weight the hood, face, and torso so every body region contributes fragments.
	var weighted_sources: Array[MeshInstance3D] = sources.duplicate()
	for item in [[hood, 6], [head, 10], [torso, 8], [visor, 1], [backpack, 1]]:
		if item[0] != null:
			for i in int(item[1]):
				weighted_sources.append(item[0])
	var center := to_global(Vector3(0, RUNNER_HEIGHT * 0.48, 0))
	var motion_scale := 0.35 if reduced_motion else 1.0
	for i in 96:
		var source: MeshInstance3D = weighted_sources[i % weighted_sources.size()]
		var world_point: Vector3
		if imported:
			var arrays: Array = mesh_arrays[source.get_instance_id()]
			var vertices: PackedVector3Array = arrays[Mesh.ARRAY_VERTEX]
			world_point = _skin_world_point(source, randi_range(0, vertices.size() - 1))
		else:
			var bounds := source.get_aabb()
			var local_point := Vector3(
				randf_range(bounds.position.x, bounds.end.x),
				randf_range(bounds.position.y, bounds.end.y),
				randf_range(bounds.position.z, bounds.end.z)
			)
			world_point = source.to_global(local_point)
		var piece := MeshInstance3D.new()
		piece.mesh = shatter_mesh
		piece.layers = int(GameConfig.data().character_lighting.layer_mask)
		piece.material_override = source.get_active_material(0) if imported else source.material_override if source.material_override != null else mat_fabric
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
		if node.position.y < shatter_floor + 0.035:
			node.position.y = shatter_floor + 0.035
			if velocity.y < 0.0:
				velocity.y *= -0.28
			velocity.x *= 0.78
			velocity.z *= 0.78
		data.velocity = velocity

func reset() -> void:
	_restore_slide_pose()
	clear_shatter()
	visual.show()
	shadow.show()
	ring.show()
	lane = 1
	position = Vector3(0, 0, 4.0)
	vertical_velocity = 0.0
	grounded = true
	ground_height = 0.0
	slide_time = 0.0
	slide_direction = -1
	run_time = 0.0
	enabled = false
	invulnerable = false
	turn_yaw = 0.0
	visual.rotation = Vector3(0.0, menu_yaw if menu_presentation else 0.0, 0.0)
	visual.position = Vector3.ZERO
	visual.scale = Vector3.ONE
	_update_character_lighting()
	slide_mirror = 1.0
	mirror_side = 1
	restart_slide_clip = false
	head_pivot.rotation = Vector3.ZERO
	trail.emitting = false
	update_recovery_glyphs(0.0, false, true)
	update_powerup_effects(0.0, false, false, true)
	if imported:
		animation_player.stop()
		animation_name = ""
		_play_imported_animation("Idle", 0.0)
		animation_player.advance(0.0)

func start() -> void:
	set_menu_presentation(false)
	enabled = true
	trail.emitting = true

func move(direction: int) -> void:
	if not enabled:
		return
	lane = clampi(lane + direction, 0, 2)
	if lane != 1:
		mirror_side = -1 if lane == 0 else 1

func jump() -> void:
	if not enabled:
		return
	var at_base_ground := position.y <= 0.02 and absf(vertical_velocity) < 0.01
	if grounded or at_base_ground:
		vertical_velocity = JUMP_VELOCITY
		grounded = false
		slide_time = 0.0
		jumped.emit()

func launch(velocity: float) -> void:
	if not enabled or position.y > 0.35:
		return
	vertical_velocity = velocity
	grounded = false
	slide_time = 0.0
	jumped.emit()

func slide() -> void:
	if not enabled:
		return
	if not grounded and position.y > 0.02:
		vertical_velocity = minf(vertical_velocity, -15.0)
	else:
		# The slide's direction is the runner's current side: the lane in
		# the side lanes, the remembered side in the centre (web parity).
		if lane != 1:
			mirror_side = -1 if lane == 0 else 1
		slide_direction = mirror_side
		# Both lanes share one authored clip, so a repeat slide has to restart it.
		restart_slide_clip = true
		if authored_animation:
			slide_mirror = float(slide_direction)
			visual.scale.x = slide_mirror
		slide_time = SLIDE_DURATION
		slid.emit()

func is_sliding() -> bool:
	return slide_time > 0.0

func tick(delta: float, speed: float, support_height: float = 0.0) -> void:
	run_time += delta * (7.5 + speed * 0.12 if enabled else 1.4)
	position.x = lerpf(position.x, LANE_X[lane], 1.0 - exp(-delta * 15.0))
	ground_height = support_height
	if enabled:
		var vertical := step_vertical(position.y, vertical_velocity, grounded, delta, support_height)
		position.y = vertical.y
		vertical_velocity = vertical.velocity
		grounded = vertical.grounded
		if vertical.landed:
			landed.emit()
		if slide_time > 0.0:
			slide_time = maxf(0.0, slide_time - delta)
	var sliding := slide_time > 0.0
	var airborne := enabled and not sliding and not grounded
	var running := enabled and grounded and not sliding
	var swing := sin(run_time) * 0.85 if running else 0.0
	var pose_blend := 1.0 - exp(-delta * 20.0)

	# For the authored clip both lanes play the one accepted pose and the left lane
	# mirrors the model, so the pose driver keeps that pose. The procedural fallback
	# has no authored clip to mirror, so it keeps its lane mirroring.
	var mirror_slide := sliding and not authored_animation and slide_direction > 0
	var raise_left := sliding and mirror_slide
	var raise_right := sliding and not mirror_slide
	var left_thigh_target := -JUMP_STRIDE_ANGLE if airborne else (1.35 if raise_left else (0.55 if sliding else -swing * 0.78))
	var right_thigh_target := JUMP_STRIDE_ANGLE if airborne else (1.35 if raise_right else (0.55 if sliding else swing * 0.78))
	var left_shin_target := JUMP_TRAIL_KNEE_BEND if airborne else (-1.65 if raise_left else (0.05 if sliding else (-0.12 - maxf(0.0, swing) * 0.82 - maxf(0.0, -swing) * 0.22 if running else -0.12)))
	var right_shin_target := JUMP_LEAD_KNEE_BEND if airborne else (-1.65 if raise_right else (0.05 if sliding else (-0.12 - maxf(0.0, -swing) * 0.82 - maxf(0.0, swing) * 0.22 if running else -0.12)))
	var left_hip_target := -0.55 if raise_left else 0.0
	var right_hip_target := 0.55 if raise_right else 0.0
	var left_arm_target := 0.55 if airborne else ((-0.7 if mirror_slide else -0.5) if sliding else swing)
	var right_arm_target := -0.55 if airborne else ((-0.5 if mirror_slide else -0.7) if sliding else -swing)
	var left_elbow_target := 0.65 if airborne else ((-0.55 if mirror_slide else -0.45) if sliding else (0.85 + maxf(0.0, -swing) * 0.25 if running else 0.12))
	var right_elbow_target := 0.65 if airborne else ((-0.45 if mirror_slide else -0.55) if sliding else (0.85 + maxf(0.0, swing) * 0.25 if running else 0.12))

	# Slides recline; the normal gait leans slightly into the run.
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
	_update_imported_animation(delta, speed, sliding, airborne, running)

	# The head tucks forward relative to the reclined torso, not head-first.
	head_pivot.rotation.x = lerpf(head_pivot.rotation.x, -1.4 if sliding else 0.0, pose_blend)
	# The authored slide already reclines onto the lane, so it owns the slide tilt;
	# adding the procedural recliner on top sank the body through the floor.
	var slide_tilt := 0.0 if authored_animation else 1.0
	visual.rotation.x = lerpf(visual.rotation.x, slide_tilt if sliding else (-0.08 if enabled else 0.0), pose_blend)
	var slide_yaw := 0.0
	if sliding:
		slide_yaw = 0.0 if authored_animation else (slide_direction * PI * 0.5 if imported else float(slide_direction))
	menu_yaw = lerpf(menu_yaw, PI if menu_presentation else 0.0, 1.0 - exp(-float(GameConfig.data().camera.menu_turn_rate) * delta))
	if absf(menu_yaw - (PI if menu_presentation else 0.0)) < 0.01:
		menu_yaw = PI if menu_presentation else 0.0
	var target_yaw := (slide_yaw if sliding else (sin(run_time) * 0.055 if running else 0.0)) + turn_yaw + menu_yaw
	visual.rotation.y = target_yaw if sliding and authored_animation else lerpf(visual.rotation.y, target_yaw, pose_blend)
	var target_y := (0.0 if authored_animation else 0.16) if sliding else (absf(sin(run_time)) * 0.045 if running else 0.0)
	visual.position.y = lerpf(visual.position.y, target_y, 1.0 - exp(-delta * 18.0))
	# Mirror bookkeeping for the authored model: slide, run and jump all
	# reflect toward the same side (the slide's captured direction while
	# sliding, the remembered lane side otherwise), so ending a slide
	# never changes the target and the model never unwinds through a
	# zero-scale flip on its way back to the run.
	if lane == 0:
		mirror_side = -1
	elif lane == 2:
		mirror_side = 1
	if authored_animation and not sliding:
		# Interpolating +1 to -1 flattens the mesh and its lighting frame.
		# Ease lane position and roll only. Reflection must stay full width.
		slide_mirror = float(mirror_side)
	visual.scale.x = slide_mirror
	if not enabled:
		visual.position.y = sin(run_time * 0.35) * 0.025
	var lane_lean: float = (LANE_X[lane] - position.x) * -0.07
	var target_roll: float = lane_lean + turn_yaw * 0.18 + (sin(run_time) * 0.018 if running else 0.0)
	visual.rotation.z = lerpf(visual.rotation.z, target_roll, 1.0 - exp(-delta * 10.0))
	_update_character_lighting()
	var has_floor := support_height > -1000.0
	shadow.visible = has_floor
	ring.visible = has_floor
	var floor_height := support_height if has_floor else 0.0
	shadow.position.y = -position.y + floor_height + 0.035
	ring.position.y = -position.y + floor_height + 0.04
	shadow.scale = Vector3.ONE * (1.0 - minf(maxf(0.0, position.y - floor_height) * 0.1, 0.45))
	ring.scale = Vector3.ONE * (1.0 + sin(run_time * 0.4) * 0.07)
	trail.emitting = enabled and not invulnerable
