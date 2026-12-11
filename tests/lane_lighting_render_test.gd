extends SceneTree
## Rendered regression for reflected character lighting. Requires a real or
## software rendering device; --headless uses a dummy renderer and cannot test it.
## godot --path . --script res://tests/lane_lighting_render_test.gd

const World = preload("res://scripts/world_environment.gd")
const Player = preload("res://scripts/player.gd")
const SIZE := 640
const MAX_MEAN_COLOR_ERROR := 0.08

var failures := 0

func _initialize() -> void:
	call_deferred("_run")

func _run() -> void:
	if RenderingServer.get_rendering_device() == null:
		printerr("LIGHTING_RENDER_TEST requires the Mobile or Forward+ renderer, without --headless")
		quit(2)
		return
	root.size = Vector2i(SIZE, SIZE)
	var scene := Node3D.new()
	root.add_child(scene)
	var world := World.new()
	scene.add_child(world)
	for light in world.find_children("*", "Light3D", true, false):
		if light.light_cull_mask & 2:
			printerr("World light leaks into the reflected character layer: ", light.name)
			failures += 1
	var player := Player.new()
	scene.add_child(player)
	var camera := Camera3D.new()
	scene.add_child(camera)
	camera.current = true
	camera.projection = Camera3D.PROJECTION_ORTHOGONAL
	camera.size = 3.3
	camera.position = Vector3(0, 1.8, 10)
	camera.look_at(Vector3(0, 1.05, 4))
	# Keep gameplay bloom enabled: matching average colour without bloom did
	# not catch the loss of neon highlights after a real lane transition.
	for geometry in world.find_children("*", "GeometryInstance3D", true, false):
		geometry.visible = false
	world.atmosphere.fog_enabled = false
	world.atmosphere.background_color = Color(0.02, 0.02, 0.02)
	DirAccess.make_dir_recursive_absolute("res://test-results")
	for id in ["yiqi", "police-bot", "operative"]:
		if not player.set_character(id):
			printerr("Character did not load: ", id)
			failures += 1
			continue
		player.ring.hide()
		player.shadow.hide()
		player.powerup_ring.hide()
		player.trail.hide()
		for pose in ["Run", "SlideRight"]:
			player.reset()
			player.start()
			player.enabled = false # Freeze presentation sway while comparing the authored pose.
			player.ring.hide()
			player.shadow.hide()
			player.powerup_ring.hide()
			player.trail.hide()
			var frames: Array[Image] = []
			for lane in [2, 0, 1, 2]:
				# Actually move left, return to centre, then move right again. Do
				# not force scale/rotation: that bypassed the reported transition.
				player.lane = lane
				player.slide_time = 0.0
				player.run_time = 0.0 # Compare matching sway phases, retaining real lane transitions.
				for frame in 90:
					player.tick(1.0 / 60.0, 18.0)
				# tick restores floor effects. Exclude their unmirrored orange
				# bloom when measuring the character's blue highlights.
				player.ring.hide()
				player.shadow.hide()
				player.trail.hide()
				player.powerup_ring.hide()
				camera.position = player.position + Vector3(0, 1.8, 6)
				camera.look_at(player.position + Vector3(0, 1.05, 0))
				player.animation_player.play(pose, 0.0)
				player.animation_player.seek(0.2, true)
				if pose == "SlideRight" and int(player.GameConfig.character(id).slide_pose_mirror) == -1:
					player._reflect_slide_pose()
				for frame in 3:
					await process_frame
				await RenderingServer.frame_post_draw
				var image := root.get_texture().get_image()
				image.save_png("res://test-results/lighting-%s-%s-%d-lane%d.png" % [id, pose, frames.size(), lane])
				frames.append(image)
			var reference_neon := _blue_energy(frames[0])
			for index in range(1, frames.size()):
				var error := _mean_color_error(frames[index], frames[0], index < 3)
				var neon := _blue_energy(frames[index]) / maxf(reference_neon, 0.001)
				print("LIGHTING_STATE %s %s state=%d colour_error=%.4f neon_retained=%.3f" % [id, pose, index, error, neon])
				if error > MAX_MEAN_COLOR_ERROR or reference_neon < 1.0 or neon < 0.7:
					printerr("Neon lighting differs after lane transition: ", id, " ", pose)
					failures += 1
	scene.queue_free()
	await process_frame
	if failures == 0:
		print("LIGHTING_RENDER_TEST_PASS: all characters retain their colours in reflected run and slide poses")
	quit(1 if failures else 0)

func _blue_energy(image: Image) -> float:
	var total := 0.0
	for y in range(0, SIZE, 2):
		for x in range(0, SIZE, 2):
			var pixel := image.get_pixel(x, y)
			total += maxf(0.0, pixel.b - pixel.r)
	return total

func _mean_color_error(left: Image, right: Image, mirrored: bool) -> float:
	var difference := 0.0
	var reference := 0.0
	var pixels := 0
	for y in range(0, SIZE, 2):
		for x in range(0, SIZE, 2):
			var l := left.get_pixel(SIZE - x - 1 if mirrored else x, y)
			var r := right.get_pixel(x, y)
			if maxf(maxf(l.r, l.g), l.b) < 0.06 and maxf(maxf(r.r, r.g), r.b) < 0.06:
				continue
			# Compare corresponding pixels; colour totals hide a missing bright rim
			# when unrelated surfaces become brighter on the reflected model.
			difference += Vector3(l.r - r.r, l.g - r.g, l.b - r.b).length()
			reference += Vector3(r.r, r.g, r.b).length()
			pixels += 1
	if pixels < 100 or reference < 0.001:
		return INF # Blank renders must never count as matching lighting.
	return difference / reference
