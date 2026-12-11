extends SceneTree
## Rendered regression for reflected character lighting. Requires a real or
## software rendering device; --headless uses a dummy renderer and cannot test it.
## godot --path . --script res://tests/lane_lighting_render_test.gd

const World = preload("res://scripts/world_environment.gd")
const Player = preload("res://scripts/player.gd")
const SIZE := 640
const MAX_MEAN_COLOR_ERROR := 0.12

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
	var player := Player.new()
	scene.add_child(player)
	var camera := Camera3D.new()
	scene.add_child(camera)
	camera.current = true
	camera.projection = Camera3D.PROJECTION_ORTHOGONAL
	camera.size = 3.3
	camera.position = Vector3(0, 1.8, 10)
	camera.look_at(Vector3(0, 1.05, 4))
	# Retain the actual gameplay light rig, but remove background geometry and
	# post effects so a changed material cannot hide behind bloom or scenery.
	for geometry in world.find_children("*", "GeometryInstance3D", true, false):
		geometry.visible = false
	world.atmosphere.glow_enabled = false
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
			var frames: Array[Image] = []
			for side in [-1, 1]:
				# Use tick's real mirror/light update, then freeze the same authored
				# pose at the same position. Lane travel and sway must not confound
				# the comparison. The opposite poses are exact geometric mirrors.
				player.lane = 0 if side < 0 else 2
				player.mirror_side = side
				player.slide_mirror = float(side)
				player.slide_time = 0.0
				player.tick(0.0, 18.0)
				player.position = Vector3(0, 0, 4)
				player.visual.rotation = Vector3.ZERO
				player.visual.position = Vector3.ZERO
				player.animation_player.play(pose)
				player.animation_player.seek(0.2, true)
				for frame in 3:
					await process_frame
				await RenderingServer.frame_post_draw
				var image := root.get_texture().get_image()
				image.save_png("res://test-results/lighting-%s-%s-%s.png" % [id, pose, "left" if side < 0 else "right"])
				frames.append(image)
			var error := _mean_color_error(frames[0], frames[1])
			print("LIGHTING_COLOR_ERROR %s %s %.4f" % [id, pose, error])
			if error > MAX_MEAN_COLOR_ERROR:
				printerr("Reflected lighting differs: ", id, " ", pose)
				failures += 1
	scene.queue_free()
	await process_frame
	if failures == 0:
		print("LIGHTING_RENDER_TEST_PASS: all characters retain their colours in reflected run and slide poses")
	quit(1 if failures else 0)

func _mean_color_error(left: Image, right: Image) -> float:
	var left_total := Vector3.ZERO
	var right_total := Vector3.ZERO
	var pixels := 0
	for y in range(0, SIZE, 2):
		for x in range(0, SIZE, 2):
			var l := left.get_pixel(SIZE - x - 1, y)
			var r := right.get_pixel(x, y)
			if maxf(maxf(l.r, l.g), l.b) < 0.06 and maxf(maxf(r.r, r.g), r.b) < 0.06:
				continue
			left_total += Vector3(l.r, l.g, l.b)
			right_total += Vector3(r.r, r.g, r.b)
			pixels += 1
	if pixels < 100 or right_total.length() < 0.001:
		return INF # Blank renders must never count as matching lighting.
	return (left_total - right_total).length() / right_total.length()
