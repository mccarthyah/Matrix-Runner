extends SceneTree
## Exercises the actual Godot roster, then exports values for the JS comparison.

const Main = preload("res://scripts/main.gd")
const Player = preload("res://scripts/player.gd")
const Config = preload("res://scripts/game_config.gd")

func _initialize() -> void:
	call_deferred("_run")

func _character_maps(player) -> Array[WeakRef]:
	var maps: Array[WeakRef] = []
	for mesh in player.model_meshes:
		for surface in mesh.mesh.get_surface_count():
			var mat := mesh.get_active_material(surface) as StandardMaterial3D
			if mat != null:
				for slot in Player.TEXTURE_SLOTS:
					if mat.get(slot) != null:
						maps.append(weakref(mat.get(slot)))
	return maps

func _run() -> void:
	var scene = load("res://scenes/main.tscn").instantiate()
	scene.test_mode = true
	root.add_child(scene)
	scene.set_physics_process(false)
	var lighting: Dictionary = Config.data().character_lighting
	assert((int(lighting.world_layer_mask) & int(lighting.layer_mask)) == 0)
	for world_light in scene.world.find_children("*", "Light3D", true, false):
		assert(world_light.light_cull_mask == int(lighting.world_layer_mask), "World lighting excludes mirrored characters")
	var constants: Dictionary = scene.get_script().get_script_constant_map()
	constants.merge(scene.player.get_script().get_script_constant_map())
	var numeric: Dictionary = {}
	for key in constants:
		if constants[key] is float or constants[key] is int or constants[key] is Array:
			numeric[key] = constants[key]
	var samples: Array = []
	for y in [-0.3, -0.03, 0.0, 0.85, 2.0]:
		for velocity in [-15.0, 0.0, 11.5, 20.0]:
			for support in [0.0, 0.85, -10000.0]:
				var result := Player.step_vertical(y, velocity, false, 1.0 / 60.0, support)
				samples.append({"y": y, "velocity": velocity, "support": support, "result": result})
	var turns: Array = []
	for turn in ["left", "right", "both"]:
		for direction in [-1, 0, 1]:
			for boost in [false, true]:
				turns.append({"turn": turn, "direction": direction, "boost": boost, "result": scene._resolve_turn(turn, direction, boost)})
	var death: Array = []
	for reduced in [false, true]:
		scene.reduced_motion = reduced
		for elapsed in [0.0, 0.05, 0.12, 0.22, 0.5, 1.4]:
			death.append({"reduced": reduced, "elapsed": elapsed, "scale": scene._death_slow_scale(elapsed)})
	scene.reduced_motion = false
	# Compare the actual spawned geometry with every web pattern. Lane choices
	# are random per engine; compare the full shape multiset independently.
	var patterns: Array = []
	var kinds := ["barrier", "beam", "wall", "shard", "magnet", "boost", "ramp", "platform", "turn", "jumpPad", "runway"]
	for pattern in 20:
		scene._clear_entities()
		scene.speed = 24.0
		scene.row_index = 10 # A scheduled Magnet makes the high pickup deterministic.
		scene._spawn_pattern(pattern)
		var shapes: Array = []
		for entity in scene.entities:
			var kind: String = kinds[entity.kind]
			var terrain: bool = kind in ["ramp", "platform", "jumpPad", "runway"]
			var y: float = entity.position.y if kind in ["shard", "magnet", "boost"] else entity.section_height if terrain else 0.0
			shapes.append([kind, entity.position.z, y, entity.section_length if terrain else 0.0, entity.section_start_height if kind == "ramp" else 0.0, entity.turn_direction])
		patterns.append(shapes)
		await process_frame
	scene._clear_entities()
	# Check actual texture lifetimes across swaps, even if nodes stay bounded.
	var previous_maps: Array[WeakRef] = []
	for cycle in 3:
		for entry in Config.characters():
			assert(scene._select_character(entry.id))
			await process_frame
			await process_frame
			var retained := previous_maps.filter(func(ref): return ref.get_ref() != null).size()
			assert(retained == 0, "Previous runner textures retained after switching to " + entry.id)
			previous_maps = _character_maps(scene.player)
			assert(not previous_maps.is_empty())
	var roster: Array = []
	for entry in Config.characters():
		assert(scene._select_character(entry.id), "Character loads: " + entry.id)
		var player = scene.player
		assert(player.imported and player.character_id == entry.id)
		assert(player.animation_player.has_animation("MenuIdle"), "Menu animation: " + entry.id)
		assert(player.animation_name == "MenuIdle" and player.menu_presentation)
		assert(is_equal_approx(player.menu_yaw, PI))
		assert(player.visual.get_child_count() == 2, "Swaps leave one imported model and one hidden fallback")
		# The authored textures must survive the GLB import on every
		# character: textured surfaces carry decodable albedo images, the
		# largest albedo is real artwork (not a flat white fallback), and
		# the textures stay embedded in the GLB import instead of being
		# extracted to standalone image files — extraction is the step
		# that lost them, leaving plain white models on device.
		var textured := 0
		var largest_albedo: Texture2D = null
		for mesh_instance in player.model_meshes:
			for surface in mesh_instance.mesh.get_surface_count():
				assert(mesh_instance.layers == int(Config.data().character_lighting.layer_mask), "Character uses its own lighting layer")
				var material := mesh_instance.get_active_material(surface) as StandardMaterial3D
				if material == null or material.albedo_texture == null:
					continue
				assert(material.cull_mode == BaseMaterial3D.CULL_BACK,
					"Reflected characters retain outward lighting normals: " + entry.id)
				textured += 1
				# Emission must stay as authored in the GLB. Forcing
				# white emission sampled from the albedo rendered the
				# human characters flat white on device (build-29
				# diagnostic); the robot's authored emissive map is a
				# different texture, so this never trips on it.
				assert(not (material.emission_enabled and material.emission_texture == material.albedo_texture),
					"No emission-from-albedo override: " + entry.id)
				# The bound texture may be the GLB-embedded image or the
				# player's GPU-safe runtime copy of it; what it must
				# never be is an extracted standalone image file.
				var tex_path := material.albedo_texture.resource_path
				assert(not (tex_path.begins_with("res://assets/") and (tex_path.ends_with(".png") or tex_path.ends_with(".jpg"))),
					"Albedo not an extracted image file: " + entry.id)
				var image := material.albedo_texture.get_image()
				assert(image != null and not image.is_empty(), "Albedo decodes: " + entry.id)
				# 24-bit RGB cannot be sampled by Metal/MoltenVK and the
				# renderer falls back to a white texture; the player must
				# hand the GPU RGBA8 (with mipmaps) instead.
				assert(image.get_format() == Image.FORMAT_RGBA8, "Albedo is GPU-safe RGBA8: " + entry.id)
				assert(image.has_mipmaps(), "Albedo has mipmaps: " + entry.id)
				if largest_albedo == null or material.albedo_texture.get_width() > largest_albedo.get_width():
					largest_albedo = material.albedo_texture
		assert(textured >= 2, "Character is textured: " + entry.id)
		var sample := largest_albedo.get_image().duplicate() as Image
		sample.resize(4, 4, Image.INTERPOLATE_BILINEAR)
		var luminance := 0.0
		for y in 4:
			for x in 4:
				var pixel := sample.get_pixel(x, y)
				luminance += 0.2126 * pixel.r + 0.7152 * pixel.g + 0.0722 * pixel.b
		assert(luminance / 16.0 < 0.9, "Largest albedo is artwork, not a white fallback: " + entry.id)
		var bounds: AABB = player._imported_bounds(true)
		assert(absf(bounds.size.y - player.RUNNER_HEIGHT) < 0.001, "Menu height: " + entry.id + str(bounds))
		assert(absf(bounds.position.y) < 0.001, "Menu feet grounded: " + entry.id + str(bounds))
		var bone: int = player._find_bone("head_05")
		assert(bone >= 0 and player._find_bone("spine3_03") >= 0)
		var initial_pose: Quaternion = player.skeleton.get_bone_pose_rotation(bone)
		for frame in 20:
			player.tick(1.0 / 30.0, 0.0)
		assert(initial_pose.angle_to(player.skeleton.get_bone_pose_rotation(bone)) > 0.001, "Menu actually animates the rig: " + entry.id)
		# The menu idle must pose the character, not leave the rig in its
		# T-shaped bind pose: the right upper arm must hang well below
		# horizontal while MenuIdle plays. (Node-local clip rotations
		# pasted onto bones verbatim left both human rigs T-posed; the
		# world-space retarget in _attach_menu_idle is what lowers them.)
		var hips_bone := -1
		var spine_bone := -1
		for index in player.skeleton.get_bone_count():
			var torso_name: String = player._normalized_bone_name(player.skeleton.get_bone_name(index))
			if hips_bone < 0 and ("hips" in torso_name or "pelvis" in torso_name):
				hips_bone = index
			if spine_bone < 0 and "spine" in torso_name:
				spine_bone = index
		assert(hips_bone >= 0 and spine_bone >= 0, "Torso bones found: " + entry.id)
		# Skeleton space is not world space (its up axis is not +Y, and
		# the first spine bone's offset can zigzag off the torso axis),
		# so hang is measured in world space against the character's
		# own hips-to-chest up: the highest spine bone minus the hips.
		var chest_bone := spine_bone
		for index in player.skeleton.get_bone_count():
			var chest_name: String = player._normalized_bone_name(player.skeleton.get_bone_name(index))
			if "spine" in chest_name or "chest" in chest_name:
				chest_bone = index
		var world_origin := func(bone: int) -> Vector3:
			return player.skeleton.to_global(player.skeleton.get_bone_global_pose(bone).origin)
		var torso_up: Vector3 = (world_origin.call(chest_bone) - world_origin.call(hips_bone)).normalized()
		var arm_bone := -1
		var forearm_bone := -1
		for index in player.skeleton.get_bone_count():
			var normalized: String = player._normalized_bone_name(player.skeleton.get_bone_name(index))
			if not ("right" in normalized or normalized.begins_with("r")):
				continue
			if "forearm" in normalized:
				forearm_bone = index
			elif "arm" in normalized and not "hand" in normalized:
				arm_bone = index
		assert(arm_bone >= 0 and forearm_bone >= 0, "Arm bones found: " + entry.id)
		var arm_direction: Vector3 = (world_origin.call(forearm_bone) - world_origin.call(arm_bone)).normalized()
		assert(arm_direction.angle_to(-torso_up) < deg_to_rad(65.0),
			"Menu idle lowers the arms (no T-pose): " + entry.id + " at " + str(rad_to_deg(arm_direction.angle_to(-torso_up))))
		# Nor may it roll the torso bones around their own axis: a
		# bake that measured source deltas from the bind T-pose left
		# the operative's spine/hips twisted ~40 degrees (its rest is
		# already a stance) while joint positions still looked right.
		for check_bone in [hips_bone, spine_bone]:
			var children: PackedInt32Array = player.skeleton.get_bone_children(check_bone)
			assert(not children.is_empty(), "Torso bone has a child: " + entry.id)
			var axis: Vector3 = (player.skeleton.get_bone_global_pose(children[0]).origin
				- player.skeleton.get_bone_global_pose(check_bone).origin).normalized()
			var pose_quat: Quaternion = player.skeleton.get_bone_global_pose(check_bone).basis.orthonormalized().get_rotation_quaternion()
			var rest_quat: Quaternion = player.skeleton.get_bone_global_rest(check_bone).basis.orthonormalized().get_rotation_quaternion()
			var delta: Quaternion = (pose_quat * rest_quat.inverse()).normalized()
			if delta.w < 0.0:
				delta = Quaternion(-delta.x, -delta.y, -delta.z, -delta.w)
			var twist := absf(rad_to_deg(2.0 * atan2(Vector3(delta.x, delta.y, delta.z).dot(axis), delta.w)))
			assert(twist < 20.0, "Menu idle does not twist the torso: " + entry.id + " bone " + str(check_bone) + " at " + str(twist))
		# Nor may the feet point away from the pelvis: matching limb
		# directions in raw world space across rigs that face opposite
		# ways in their scenes left every foot yawed ~130 degrees (toes
		# backwards under a frontal pelvis) while the downward limbs
		# hid the error. The bake aligns limbs in the target's body
		# frame; both feet must land within a stride's splay of the
		# hips' facing.
		var world_pos := func(bone: int) -> Vector3:
			return player.skeleton.global_transform * player.skeleton.get_bone_global_pose(bone).origin
		var leg_bones := {}
		for index in player.skeleton.get_bone_count():
			var n: String = player._normalized_bone_name(player.skeleton.get_bone_name(index))
			var side := ""
			if "left" in n or n.begins_with("l"):
				side = "left"
			elif "right" in n or n.begins_with("r"):
				side = "right"
			if side == "":
				continue
			if "upleg" in n or "thigh" in n or n.begins_with("lleg") or n.begins_with("rleg"):
				leg_bones[side + "_thigh"] = index
			elif "toe" in n:
				leg_bones[side + "_toe"] = index
			elif "foot" in n:
				leg_bones[side + "_foot"] = index
		assert(leg_bones.size() == 6, "Leg bones found: " + entry.id + " got " + str(leg_bones.keys()))
		var hips_up: Vector3 = (world_pos.call(chest_bone) - world_pos.call(hips_bone)).normalized()
		var hips_right: Vector3 = (world_pos.call(leg_bones["left_thigh"]) - world_pos.call(leg_bones["right_thigh"])).normalized()
		var hips_fwd: Vector3 = hips_right.cross(hips_up).normalized()
		var hips_yaw := rad_to_deg(atan2(hips_fwd.x, hips_fwd.z))
		for side in ["left", "right"]:
			var foot_dir: Vector3 = world_pos.call(leg_bones[side + "_toe"]) - world_pos.call(leg_bones[side + "_foot"])
			foot_dir.y = 0.0
			assert(foot_dir.length() > 0.001, "Foot direction measurable: " + entry.id + " " + side)
			var rel_yaw: float = absf(wrapf(rad_to_deg(atan2(foot_dir.x, foot_dir.z)) - hips_yaw, -180.0, 180.0))
			assert(rel_yaw < 35.0, "Menu idle feet face with the pelvis: " + entry.id + " " + side + " at " + str(rel_yaw))
		scene.start_run()
		assert(not player.menu_presentation and player.menu_yaw > 1.0, "Run turns away smoothly")
		for frame in 120:
			player.tick(1.0 / 60.0, 18.0)
		for lane in [2, 0, 1, 2]:
			player.lane = lane
			for frame in 45:
				player.tick(1.0 / 60.0, 18.0)
			assert(player.mirror_side == (-1 if lane == 0 or lane == 1 else 1))
			for light in player.character_lights:
				assert(light.light_cull_mask == int(Config.data().character_lighting.layer_mask))
				var rest: Transform3D = light.get_meta("rest_transform")
				if light is DirectionalLight3D:
					var expected: Vector3 = (player.visual.basis * rest.basis * Vector3.FORWARD).normalized()
					assert(expected.dot(light.basis * Vector3.FORWARD) > 0.9999, "Directional neon follows the reflected pose")
		assert(player.animation_name == "Run" and absf(player.menu_yaw) < 0.01)
		for direction in [-1, 1]:
			player.lane = 0 if direction < 0 else 2
			player.position.x = player.LANE_X[player.lane]
			player.slide()
			for frame in 30:
				player.tick(1.0 / 60.0, 18.0)
			assert(player.animation_name == "SlideRight")
			assert(player.slide_direction == direction and player.visual.scale.x * direction > 0.9)
			var issues: Array = player.slide_contract_issues()
			assert(issues.is_empty(), entry.id + " slide: " + str(issues))
			var lengths: Array[float] = []
			for slide_joint in player.skeleton.get_bone_count():
				lengths.append(player.skeleton.get_bone_pose(slide_joint).origin.length())
			var corrected_head: Vector3 = player.head_world_position() - player.bone_world_position("hips_00")
			player._restore_slide_pose()
			var source_head: Vector3 = player.head_world_position() - player.bone_world_position("hips_00")
			if entry.slide_pose_mirror == -1:
				assert(corrected_head.x * source_head.x < 0.0, "Requested slide lean reverses: " + entry.id)
				for slide_joint in player.skeleton.get_bone_count():
					if player.skeleton.get_bone_parent(slide_joint) >= 0 and slide_joint != player._find_bone("hips_00"):
						assert(absf(lengths[slide_joint] - player.skeleton.get_bone_pose(slide_joint).origin.length()) < 0.001, "Slide preserves limb lengths")
				player._reflect_slide_pose()
			else:
				assert(corrected_head.distance_to(source_head) < 0.0001, "Yiqi's slide is unchanged")
			player.tick(1.2, 18.0)
			assert(player.animation_name == "Run" and player._slide_source.is_empty(), "Slide correction ends before returning to run")
			assert(player.visual.scale.x * direction > 0.9, "Slide exit keeps reflection")
		player.jump()
		player.tick(0.1, 18.0)
		assert(player.animation_name == "Jump" and player.position.y > 0.5)
		assert(player.magnet_target().is_finite() and player.head_world_position().is_finite())
		player.update_powerup_effects(0.1, true, true, false)
		assert(player.powerup_ring.visible)
		scene.end_run()
		assert(player.shatter_pieces.size() == 96, "Every rig supports death fragments")
		scene.return_to_menu()
		roster.append({"id": entry.id, "model": entry.model, "menu_idle": entry.menu_idle, "slide_pose_mirror": entry.slide_pose_mirror})
	# Repeated switching back to the original must not accumulate ghost models.
	assert(scene._select_character("operative"))
	assert(scene.player.visual.get_child_count() == 2)
	scene.start_run()
	scene._handle_swipe(Vector2.ZERO)
	scene._handle_swipe(Vector2(23, 0))
	assert(scene.player.lane == 1 and not scene.player.is_sliding(), "Taps and tiny drags do not trigger actions")
	scene._handle_swipe(Vector2(60, 0))
	assert(scene.player.lane == 2)
	scene.return_to_menu()
	# Exercise real corner handoffs for every rig: flat, raised, airborne,
	# boosted and a small penetration that used to miss the floor forever.
	for character in Config.characters():
		assert(scene._select_character(character.id))
		for direction in [-1, 1]:
			for fixture in [[0.0, 0.0, true], [0.85, 0.0, true], [2.0, -12.0, false], [-0.04, -2.0, false]]:
				scene.start_run()
				scene._clear_entities()
				scene.boost_time = 6.0
				scene.player.invulnerable = true
				scene.player.lane = 0
				scene.player.position.x = -2.8
				scene.player.mirror_side = -1
				scene.player.slide_mirror = -1.0
				scene.player.visual.scale.x = -1.0
				scene.player.position.y = fixture[0]
				scene.player.vertical_velocity = fixture[1]
				scene.player.grounded = fixture[2]
				var junction = scene._spawn_turn("both", -3.0)
				scene._begin_turn(direction, junction)
				scene.next_row_at = INF
				for frame in 100:
					scene._physics_process(1.0 / 60.0)
					assert(scene.player.position.y >= 0.0, "Corner cannot cross the solid base floor: " + character.id)
					assert(scene.player.visual.global_basis.y.normalized().dot(Vector3.UP) > 0.9,
						"Mirrored corner keeps the visual upright: " + character.id)
					assert(scene.player.head_world_position().y > 0.5, "Mirrored corner keeps the model above the floor")
				assert(scene.player.grounded and is_zero_approx(scene.player.position.y), "Corner rejoins the base floor: " + character.id)
				scene.return_to_menu()
				await process_frame
	for size in [Vector2i(1280, 720), Vector2i(720, 1280), Vector2i(844, 390)]:
		root.size = size
		await process_frame
		await process_frame
		scene._apply_layout(size.y > size.x)
		assert(is_equal_approx(scene.camera_base_fov, Config.data().camera.fov))
		for button in scene.hud.character_buttons.values():
			assert(root.get_visible_rect().encloses(button.get_global_rect()), "Roster fits " + str(size))
		assert(root.get_visible_rect().encloses(scene.hud.character_credit.get_global_rect()))
	# Check real save/load with an isolated filename, never the player's save.
	var writer = Main.new()
	writer.save_path = "user://neonfinity-parity-test.cfg"
	writer.selected_character = "police-bot"
	writer.total_shards = 123
	writer._save()
	var reader = Main.new()
	reader.save_path = writer.save_path
	reader._load_save()
	assert(reader.selected_character == "police-bot" and reader.total_shards == 123)
	DirAccess.remove_absolute(writer.save_path)
	reader.free()
	writer.free()
	var report := {"constants": numeric, "camera": Config.data().camera, "lighting": Config.data().character_lighting, "input": Config.data().input, "roster": roster, "unlock_all": Config.data().unlock_all, "vertical": samples, "turns": turns, "death": death, "patterns": patterns}
	for argument in OS.get_cmdline_user_args():
		if argument.begins_with("--contract-path="):
			var file := FileAccess.open(argument.trim_prefix("--contract-path="), FileAccess.WRITE)
			file.store_string(JSON.stringify(report, "  "))
	scene.queue_free()
	await process_frame
	print("PARITY_TEST_PASS: roster/menu animation/switching/slide/jump/magnet/death/save/layout")
	quit(0)
