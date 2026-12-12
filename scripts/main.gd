extends Node3D
## NEONFINITY — game state, procedural director, collision and persistence.

const GameConfig = preload("res://scripts/game_config.gd")
const WorldScript = preload("res://scripts/world_environment.gd")
const PlayerScript = preload("res://scripts/player.gd")
const EntityScript = preload("res://scripts/entities.gd")
const HudScript = preload("res://scripts/hud.gd")
const AudioScript = preload("res://scripts/synth_audio.gd")

const PLAYER_Z := 4.0
const SPAWN_Z := -112.0
const SAVE_PATH := "user://matrix_runner.cfg"
const BASE_SPEED := 18.0
const MAX_SPEED := 34.0
const STUMBLE_DURATION := 10.0
const MAGNET_DURATION := 8.0
const BOOST_DURATION := 6.0
const BOOST_MULTIPLIER := 1.35
const DEATH_DURATION := 1.4
const REDUCED_DEATH_DURATION := 0.75
const DEATH_SLOW_SCALE := 0.18
const MAGNET_RANGE := 14.0
const MAGNET_PULL := 12.0
# A pulled shard this close to the runner's chest counts as collected.
const MAGNET_COLLECT_RADIUS := 0.55
const POWERUP_ROW_INTERVAL := 10
const TURN_MIN_DISTANCE := 640.0
const TURN_MAX_DISTANCE := 960.0
const AREA_TRANSITION_LENGTH := 90.0
const AREA_TRANSITION_LEAD := 120.0
const AREA_MIN_DISTANCE := 1200.0
const AREA_MAX_DISTANCE := 1600.0
const FIRST_AREA_TRANSITION_AT := 900.0
const TURN_INPUT_DISTANCE := 22.0
const TURN_BARRIER_OFFSET := 4.65
const TURN_CENTER_OFFSET := 4.65
const POST_TURN_HAZARD_DISTANCE := 75.0
const POST_TURN_HAZARD_Z := PLAYER_Z - POST_TURN_HAZARD_DISTANCE
const POST_TURN_SAFE_SPAWN_Z := -8.0
const POST_TURN_RECOVERY_SHARDS := 16
const POST_TURN_DETAIL_HILL_Z := -51.0
const POST_TURN_DETAIL_SHARD_Z := -61.5
const POST_TURN_DETAIL_SHARDS_PER_LANE := 4
const POST_TURN_CONNECTOR_Z := -77.0
const POST_TURN_CONNECTOR_SPACING := 4.5
const POST_TURN_CONNECTOR_SHARDS_PER_LANE := 5
const CAMERA_TURN_DURATION := 0.72
const TURN_TRAVEL_SCALE := 0.45
const POST_TURN_REVEAL_MIN_HAZARD_DISTANCE := POST_TURN_HAZARD_DISTANCE - MAX_SPEED * BOOST_MULTIPLIER * CAMERA_TURN_DURATION * TURN_TRAVEL_SCALE
const POWERUP_Z_OFFSET := -10.0
const SHARD_HEIGHT := 1.15
const JUMP_PAD_VELOCITY := 20.0
const JUMP_PAD_APEX_TIME := JUMP_PAD_VELOCITY / 30.0
const JUMP_PAD_FLIGHT_TIME := JUMP_PAD_APEX_TIME * 2.0
const JUMP_PAD_Z := SPAWN_Z + 12.0
const JUMP_PAD_LENGTH := 3.2
const JUMP_PAD_RUNWAY_HEIGHT := 4.5
const JUMP_PAD_RUNWAY_NEAR_DISTANCE := 16.0
const JUMP_PAD_RUNWAY_LENGTH := 30.0
const JUMP_PAD_RUNWAY_TOP_SHARDS := 7
const JUMP_PAD_BARRIER_HEIGHT := 4.8
const JUMP_PAD_BARRIER_LENGTH := 4.5
const JUMP_PAD_BARRIER_NEAR_TIME := 0.45
const JUMP_PAD_BARRIER_POWERUP_LIFT := 1.5
const JUMP_PAD_ROW_MARGIN := 10.0
const JUMP_PAD_ARC_TIME_OFFSETS := [0.4, 0.3, 0.2, 0.1, 0.0, -0.1, -0.2, -0.3, -0.4]
const BASE_PATTERN_COUNT := 13
const JUMP_PAD_PATTERN := 13
const JUMP_PAD_RUNWAY_PATTERN := 14
const JUMP_PAD_BARRIER_PATTERN := 15
const JUMP_PAD_BARRIER_POWERUP_PATTERN := 16
const STANDARD_PATTERN_COUNT := 17
const TURN_PATTERN_START := 17
const PATTERN_COUNT := 20
const RAMP_LENGTH := 6.0
const PLATFORM_LENGTH := 4.5
const PLATFORM_HEIGHT := 0.85
const GROUND_SNAP_DISTANCE := 0.6
const TERRAIN_POWERUP_Z_OFFSET := 18.0
const PLAYER_COLLECTION_HEIGHT := 1.1
const BARRIER_ARC_TIME_OFFSETS := [0.2, 0.1, 0.0, -0.1, -0.2]
const BARRIER_ARC_REFERENCE_SPEED := 24.0

enum State { MENU, RUNNING, DYING, PAUSED, GAME_OVER }

var state := State.MENU
var world: Node3D
var player: Node3D
var course_root: Node3D
var course_heading := 0.0
var camera_heading := 0.0
var turn_count := 0
var last_turn_direction := 0
var last_turn_automatic := false
var active_turn: Dictionary = {}
var camera: Camera3D
# Orientation layout (see _detect_layout): the project follows the device
# sensor (display/window/handheld/orientation = Sensor), so the layout is
# derived live from the window aspect and swapped whenever it flips.
var portrait_layout := false
var camera_base_fov := 52.0
var camera_base_height := 5.1
var camera_back_distance := 8.5
var menu_camera_height := 4.8
var menu_camera_distance := 12.5
var entity_root: Node3D
var hud: CanvasLayer
var audio: Node
var entities: Array[Node3D] = []
var rng := RandomNumberGenerator.new()

var distance := 0.0
var shards := 0
var score := 0
var best_score := 0
var speed := BASE_SPEED
var elapsed := 0.0
var next_row_at := 24.0
var next_turn_at := INF
var next_area_at := INF
var area_transition: Dictionary = {}
var area_not_before := 0.0
var row_terrain_extra := 0.0
var row_index := 0
var save_path := SAVE_PATH
var selected_character := "operative"
var total_shards := 0
var sound_enabled := true
var reduced_motion := false
var shake_time := 0.0
var stumble_time := 0.0
var magnet_time := 0.0
var boost_time := 0.0
var death_time := 0.0
var death_scale := 1.0
var death_old_best := 0
var smashed_obstacles := 0
var menu_time := 0.0
var swipe_start := Vector2.ZERO
var swipe_active := false
var test_mode := false

func _ready() -> void:
	Diagnostics.install()
	test_mode = test_mode or "--smoke-test" in OS.get_cmdline_user_args()
	rng.randomize()
	# Detect the orientation the device is already held in and pick the
	# landscape/portrait layout NOW, synchronously: the camera framing
	# and HUD arrangement below are built from it, so the very first
	# visible frame is already in the correct orientation.
	_detect_layout()
	get_tree().root.size_changed.connect(_on_root_size_changed)
	call_deferred("_recheck_layout_after_boot")
	_load_save()
	_build_input_map()
	course_root = Node3D.new()
	course_root.name = "ContinuousCourse"
	add_child(course_root)
	entity_root = Node3D.new()
	entity_root.name = "Entities"
	course_root.add_child(entity_root)
	world = WorldScript.new()
	world.name = "DigitalWorld"
	course_root.add_child(world)
	player = PlayerScript.new()
	player.name = "Runner"
	player.character_id = selected_character
	course_root.add_child(player)
	selected_character = player.character_id
	_build_camera()
	audio = AudioScript.new()
	add_child(audio)
	audio.enabled = sound_enabled
	hud = HudScript.new()
	add_child(hud)
	hud.apply_layout(portrait_layout)
	_connect_ui()
	world.reduced_motion = reduced_motion
	hud.set_reduced_motion(reduced_motion)
	hud.set_sound(sound_enabled)
	hud.show_menu(best_score)
	hud.set_character_selection(selected_character, total_shards, best_score)
	player.set_menu_presentation(true)
	player.jumped.connect(func(): audio.play("jump"))
	player.slid.connect(func(): audio.play("slide"))
	# Opt-in automated smoke test: godot --path . -- --smoke-test
	if "--smoke-test" in OS.get_cmdline_user_args():
		test_mode = true
		call_deferred("_run_smoke_test")

## True when the window is taller than wide. Square counts as landscape:
## the race layouts are tuned for width >= height, and the portrait
## camera only exists to rescue genuinely narrow viewports.
static func is_portrait_size(size: Vector2) -> bool:
	return size.y > size.x

func _detect_layout() -> void:
	# DisplayServer reports the physical screen in the orientation the
	# device is held in right now; fall back to the viewport if the
	# platform has no screen (e.g. headless test runs).
	var size := Vector2(DisplayServer.screen_get_size())
	if size.x <= 0.0 or size.y <= 0.0:
		size = get_viewport().get_visible_rect().size
	_apply_layout(is_portrait_size(size))

func _on_root_size_changed() -> void:
	# The sensor rotated the device (or the desktop window was resized):
	# swap layouts only when the aspect actually crosses, so the damped
	# camera/HUD never churn on ordinary resizes.
	var size := get_viewport().get_visible_rect().size
	if is_portrait_size(size) != portrait_layout:
		_apply_layout(is_portrait_size(size))
	elif hud != null:
		hud.apply_layout(portrait_layout)

func _recheck_layout_after_boot() -> void:
	# A rotation that lands while the boot splash is still up can be
	# missed entirely: the window may be created before the turn, so no
	# size_changed is ever delivered for it, or the first one reports
	# the pre-rotation size. Once the first frames are through, the
	# viewport reflects the window as it truly is even if the signal
	# was lost, so re-derive from it and settle before the player
	# sees a frame in the wrong layout.
	await get_tree().process_frame
	await get_tree().process_frame
	var size := get_viewport().get_visible_rect().size
	if size.x <= 0.0 or size.y <= 0.0:
		size = Vector2(DisplayServer.screen_get_size())
	if size.x > 0.0 and size.y > 0.0 and is_portrait_size(size) != portrait_layout:
		_apply_layout(is_portrait_size(size))

func _apply_layout(portrait: bool) -> void:
	portrait_layout = portrait
	get_tree().root.content_scale_size = Vector2i(720, 1280) if portrait else Vector2i(1280, 720)
	# One camera specification serves portrait and landscape in both engines.
	var framing: Dictionary = GameConfig.data().camera
	camera_base_fov = framing.fov
	camera_base_height = framing.height
	camera_back_distance = framing.chase_distance
	menu_camera_height = framing.menu_height
	menu_camera_distance = framing.menu_distance
	if camera != null and state == State.MENU:
		_aim_menu_camera()
	if hud != null:
		hud.apply_layout(portrait_layout)

func _build_camera() -> void:
	camera = Camera3D.new()
	camera.name = "ChaseCamera"
	camera.position = Vector3(1.2, menu_camera_height, menu_camera_distance)
	camera.fov = camera_base_fov
	camera.near = 0.1
	camera.far = 240.0
	add_child(camera)
	_aim_menu_camera()
	camera.current = true

func _build_input_map() -> void:
	_add_key_action("move_left", [KEY_A, KEY_LEFT])
	_add_key_action("move_right", [KEY_D, KEY_RIGHT])
	_add_key_action("jump", [KEY_W, KEY_UP, KEY_SPACE])
	_add_key_action("slide", [KEY_S, KEY_DOWN])
	_add_key_action("pause", [KEY_ESCAPE, KEY_P])

func _add_key_action(action: StringName, keys: Array) -> void:
	if not InputMap.has_action(action):
		InputMap.add_action(action)
	for key in keys:
		var event := InputEventKey.new()
		event.physical_keycode = key
		InputMap.action_add_event(action, event)

func _connect_ui() -> void:
	hud.start_requested.connect(start_run)
	hud.restart_requested.connect(start_run)
	hud.resume_requested.connect(resume_run)
	hud.quit_to_menu_requested.connect(return_to_menu)
	hud.pause_requested.connect(pause_run)
	hud.lane_requested.connect(_move_lane)
	hud.jump_requested.connect(_jump)
	hud.slide_requested.connect(_slide)
	hud.sound_toggled.connect(_toggle_sound)
	hud.motion_toggled.connect(_toggle_motion)
	hud.character_requested.connect(_select_character)

func _select_character(id: String) -> bool:
	if state != State.MENU:
		return false
	var entry := GameConfig.character(id)
	if not GameConfig.is_unlocked(entry, total_shards, best_score):
		return false
	if not player.set_character(entry.id):
		hud.set_character_selection(selected_character, total_shards, best_score)
		hud.show_toast("CHARACTER UNAVAILABLE", 1.8)
		return false
	selected_character = player.character_id
	hud.set_character_selection(selected_character, total_shards, best_score)
	player.set_menu_presentation(true)
	_save()
	audio.play("click")
	return true

func _update_area_hud() -> void:
	if not area_transition.is_empty():
		var target: Dictionary = world.AREA_PROFILES[int(area_transition.target_index)]
		if distance < float(area_transition.start_at):
			hud.set_area(target.code, "LINK IN %d M" % ceili(area_transition.start_at - distance))
		else:
			hud.set_area("AREA LINK", "%s → %s // %d%%" % [world.area.name, target.name, roundi(float(area_transition.progress) * 100.0)])
	else:
		hud.set_area(world.area.code, world.area.name)

func _update_area_director() -> void:
	if area_transition.is_empty() and not is_inf(next_area_at) and not _has_pending_turn() and distance >= maxf(area_not_before, next_area_at - AREA_TRANSITION_LEAD):
		var start_at := next_area_at if distance <= next_area_at else distance + AREA_TRANSITION_LEAD
		var target_index: int = (world.area_index + 1) % world.AREA_PROFILES.size()
		area_transition = {"target_index": target_index, "start_at": start_at, "progress": 0.0, "started": false}
		if not is_inf(next_turn_at):
			next_turn_at = maxf(next_turn_at, start_at + AREA_TRANSITION_LENGTH + 180.0)
		world.create_area_transition(target_index, start_at, distance)
		hud.show_toast("%s // TRANSITION AHEAD" % world.AREA_PROFILES[target_index].name, 1.5)
	if area_transition.is_empty():
		return
	area_transition.progress = clampf((distance - float(area_transition.start_at)) / AREA_TRANSITION_LENGTH, 0.0, 1.0)
	if distance >= float(area_transition.start_at):
		if not area_transition.started:
			area_transition.started = true
			Diagnostics.note("area_link_begin target=%s distance=%d" % [world.AREA_PROFILES[int(area_transition.target_index)].name, int(distance)])
			hud.show_toast("%s // LINKING" % world.AREA_PROFILES[int(area_transition.target_index)].name, 1.2)
		world.set_area_transition(int(area_transition.target_index), float(area_transition.progress))
	if float(area_transition.progress) >= 1.0:
		Diagnostics.note("area_link_end area=%s distance=%d" % [world.AREA_PROFILES[int(area_transition.target_index)].name, int(distance)])
		var target_index := int(area_transition.target_index)
		area_transition = {}
		world.set_area(target_index)
		next_area_at = _next_area_distance(distance)
		hud.show_toast("%s // ONLINE" % world.area.name, 1.4)
	_update_area_hud()

func _reset_course() -> void:
	course_root.transform = Transform3D.IDENTITY
	course_heading = 0.0
	camera_heading = 0.0
	turn_count = 0
	last_turn_direction = 0
	last_turn_automatic = false
	active_turn = {}
	area_transition = {}
	next_area_at = INF
	area_not_before = 0.0
	player.turn_yaw = 0.0
	world.set_area(0)
	_update_area_hud()
	world.set_forward_limit(null)
	camera.position = Vector3(1.2, menu_camera_height, menu_camera_distance)
	_aim_menu_camera()

# Test-only: rotate the course exactly as a junction does, so course-space logic
# (the magnet pull) can be checked from a non-zero heading.
func _force_course_turn(direction: int) -> float:
	_begin_turn(direction, _spawn_entity(EntityScript.Kind.TURN, 1, SPAWN_Z), false)
	return course_heading

func _begin_turn(direction: int, junction: Node3D, automatic: bool = false) -> void:
	Diagnostics.note("turn_begin dir=%d auto=%s distance=%d" % [direction, str(automatic), int(distance)])
	entities.erase(junction)
	# Never carry pre-spawned rows onto the new heading. The complete exit is
	# built before the camera swings, with its hazards exactly 75 metres away.
	_clear_entities()
	player.lane = 1
	player.position.x = 0.0
	# The route turns exactly 90 degrees now; only the camera eases afterward.
	junction.reparent(self, true)
	junction.turn_barrier.hide()
	var angle := -float(direction) * PI * 0.5
	var pivot := player.global_position
	var rotated := course_root.global_transform
	rotated.origin -= pivot
	rotated = Transform3D(Basis(Vector3.UP, angle), Vector3.ZERO) * rotated
	rotated.origin += pivot
	course_root.global_transform = rotated
	course_heading += angle
	turn_count += 1
	area_not_before = distance + 180.0
	next_turn_at = _next_turn_distance(distance)
	last_turn_direction = direction
	last_turn_automatic = automatic
	active_turn = {
		"entity": junction, "direction": direction, "elapsed": 0.0, "progress": 0.0,
		"camera_start": camera_heading, "camera_target": course_heading,
	}
	_spawn_pattern(-1, true)
	_schedule_next_row()
	world.set_forward_limit(null)
	var turn_label := "BOOST // " + ("LEFT" if direction < 0 else "RIGHT") + " AUTO-TURN" if automatic else ("LEFT" if direction < 0 else "RIGHT") + " TURN // 90°"
	hud.show_toast(turn_label, 1.2)
	audio.play("move")

func _update_turn(delta: float, travel: float) -> void:
	if active_turn.is_empty():
		player.turn_yaw = 0.0
		return
	active_turn.elapsed += delta
	var linear_progress := minf(1.0, float(active_turn.elapsed) / CAMERA_TURN_DURATION)
	var t := linear_progress
	var progress := t * t * t * (t * (t * 6.0 - 15.0) + 10.0)
	active_turn.progress = progress
	camera_heading = lerpf(float(active_turn.camera_start), float(active_turn.camera_target), progress)
	var junction: Node3D = active_turn.entity
	junction.global_position += Vector3(0, 0, travel).rotated(Vector3.UP, course_heading)
	player.turn_yaw = -float(active_turn.direction) * sin(progress * PI) * 0.24
	if linear_progress >= 1.0:
		Diagnostics.note("turn_end distance=%d" % int(distance))
		camera_heading = active_turn.camera_target
		# The completed junction is already behind the runner at settling.
		junction.queue_free()
		active_turn = {}
		player.turn_yaw = 0.0

func _has_pending_turn() -> bool:
	if not active_turn.is_empty():
		return true
	for entity in entities:
		if is_instance_valid(entity) and entity.kind == EntityScript.Kind.TURN and not entity.passed:
			return true
	return false

func _update_junction_visibility() -> void:
	if not active_turn.is_empty():
		return
	for entity in entities:
		if is_instance_valid(entity) and entity.kind == EntityScript.Kind.TURN and not entity.passed:
			world.set_forward_limit(entity.position.z - TURN_BARRIER_OFFSET)
			return
	world.set_forward_limit(null)

func start_run() -> void:
	Diagnostics.note("run_start character=" + str(player.character_id if player != null else "?"))
	_clear_entities()
	_reset_course()
	distance = 0.0
	shards = 0
	score = 0
	speed = BASE_SPEED
	elapsed = 0.0
	shake_time = 0.0
	stumble_time = 0.0
	magnet_time = 0.0
	boost_time = 0.0
	smashed_obstacles = 0
	death_time = 0.0
	death_scale = 1.0
	next_row_at = 24.0
	next_turn_at = INF if test_mode else _next_turn_distance(0.0)
	next_area_at = INF if test_mode else FIRST_AREA_TRANSITION_AT
	row_terrain_extra = 0.0
	row_index = 0
	state = State.RUNNING
	player.reset()
	player.start()
	hud.show_game()
	hud.update_stats(0, 0, 0, speed, 0.0, 0.0, 0.0)
	hud.begin_countdown()
	audio.play("start")
	# Readable opening sequence before procedural patterns take over.
	_spawn_shard_line(1, -28.0, 5)
	_spawn_barrier(1, -48.0)
	_spawn_shard_line(0, -59.0, 4)
	_spawn_entity(EntityScript.Kind.WALL, 1, -72.0)
	_spawn_entity(EntityScript.Kind.BEAM, 0, -90.0)

func pause_run() -> void:
	if state != State.RUNNING:
		return
	state = State.PAUSED
	hud.show_pause()
	audio.play("click")

func resume_run() -> void:
	if state != State.PAUSED:
		return
	state = State.RUNNING
	hud.hide_pause()
	audio.play("click")

func return_to_menu() -> void:
	_clear_entities()
	_reset_course()
	state = State.MENU
	shake_time = 0.0
	stumble_time = 0.0
	magnet_time = 0.0
	boost_time = 0.0
	smashed_obstacles = 0
	death_time = 0.0
	death_scale = 1.0
	player.reset()
	player.set_menu_presentation(true)
	hud.show_menu(best_score)
	hud.set_character_selection(selected_character, total_shards, best_score)
	audio.play("click")

func end_run() -> void:
	if state != State.RUNNING:
		return
	Diagnostics.note("run_end distance=%d score=%d" % [int(distance), score])
	state = State.DYING
	death_time = 0.0
	death_scale = 1.0
	death_old_best = best_score
	player.enabled = false
	player.trail.emitting = false
	player.shatter(reduced_motion, 0.0)
	player.update_recovery_glyphs(0.0, false, true)
	stumble_time = 0.0
	magnet_time = 0.0
	boost_time = 0.0
	player.update_powerup_effects(0.0, false, false, true)
	shake_time = 0.0 if reduced_motion else 0.45
	hud.impact()
	audio.play("hit")
	best_score = maxi(best_score, score)
	_save()
	hud.game_over.visible = false
	hud.touch_controls.visible = false
	hud.toast_time = 0.0
	hud.toast.text = ""
	hud.countdown_time = 0.0
	hud.countdown_label.text = ""
	hud.update_stats(score, int(distance), shards, speed, 0.0, 0.0, 0.0)

func _death_slow_scale(elapsed_time: float) -> float:
	var ramp := 0.12 if reduced_motion else 0.22
	var target := 0.45 if reduced_motion else DEATH_SLOW_SCALE
	return lerpf(1.0, target, clampf(elapsed_time / ramp, 0.0, 1.0))

func _finish_run() -> void:
	if state != State.DYING:
		return
	state = State.GAME_OVER
	hud.show_results(score, int(distance), shards, best_score, score > death_old_best and score > 0)

func _handle_obstacle_hit() -> void:
	Diagnostics.note("stumble distance=%d" % int(distance))
	if stumble_time > 0.0:
		end_run()
		return
	stumble_time = STUMBLE_DURATION
	shake_time = 0.0 if reduced_motion else 0.65
	hud.impact()
	audio.play("hit")
	hud.show_toast("CONNECTION UNSTABLE // NEXT HIT LOST", 2.4)
	hud.update_stats(score, int(distance), shards, speed, stumble_time, magnet_time, boost_time)

func _physics_process(delta: float) -> void:
	match state:
		State.MENU:
			menu_time += delta
			world.advance(delta * 2.2, delta)
			player.tick(delta, 0.0)
			_update_menu_camera(delta)
		State.RUNNING:
			elapsed += delta
			stumble_time = maxf(0.0, stumble_time - delta)
			if magnet_time > 0.0:
				magnet_time = maxf(0.0, magnet_time - delta)
				if magnet_time <= 0.0:
					Diagnostics.note("magnet_off distance=%d" % int(distance))
			if boost_time > 0.0:
				boost_time = maxf(0.0, boost_time - delta)
				if boost_time <= 0.0:
					Diagnostics.note("boost_off distance=%d" % int(distance))
			var base_speed := minf(MAX_SPEED, BASE_SPEED + distance * 0.0075)
			speed = base_speed * (BOOST_MULTIPLIER if boost_time > 0.0 else 1.0)
			# Keep the prebuilt exit moving gently throughout the camera reveal.
			# The settling frame cannot overshoot the derived hazard safety budget.
			var steering_delta := minf(delta, maxf(0.0, CAMERA_TURN_DURATION - float(active_turn.elapsed))) if not active_turn.is_empty() else delta
			var travel := speed * steering_delta * (TURN_TRAVEL_SCALE if not active_turn.is_empty() else 1.0)
			distance += travel
			score = int(distance * 10.0) + shards * 100
			world.advance(travel, delta)
			_update_turn(delta, travel)
			var support_height := _support_height_at(player.position.y, travel)
			player.tick(delta, speed, support_height)
			player.update_powerup_effects(delta, magnet_time > 0.0, boost_time > 0.0, reduced_motion)
			_update_camera(delta)
			_update_entities(travel, delta)
			if state == State.RUNNING:
				_update_area_director()
			_update_junction_visibility()
			if state != State.RUNNING:
				return
			player.update_recovery_glyphs(delta, stumble_time > 0.0, reduced_motion)
			if distance >= next_row_at and not _has_pending_turn():
				_spawn_pattern()
				_schedule_next_row()
			hud.update_stats(score, int(distance), shards, speed, stumble_time, magnet_time, boost_time)
		State.DYING:
			death_time += delta
			death_scale = _death_slow_scale(death_time)
			var slowed_delta := delta * death_scale
			var travel := speed * slowed_delta
			world.advance(travel, slowed_delta)
			for entity in entities:
				if is_instance_valid(entity):
					entity.advance(travel, slowed_delta)
			_update_junction_visibility()
			player.tick_shatter(slowed_delta)
			_update_camera(delta)
			var duration := REDUCED_DEATH_DURATION if reduced_motion else DEATH_DURATION
			if death_time >= duration:
				_finish_run()
		State.GAME_OVER:
			world.advance(0.0, delta * death_scale)
			player.tick_shatter(delta * death_scale)
			_update_camera(delta)
		State.PAUSED:
			pass

func _update_menu_camera(delta: float) -> void:
	var target_x := 1.2 + sin(menu_time * 0.16) * (0.0 if reduced_motion else 0.3)
	camera.position.x = lerpf(camera.position.x, target_x, 1.0 - exp(-delta * 2.0))
	camera.position.y = lerpf(camera.position.y, menu_camera_height, 1.0 - exp(-delta * 2.0))
	camera.position.z = lerpf(camera.position.z, menu_camera_distance, 1.0 - exp(-delta * 2.0))
	_aim_menu_camera()

func _aim_menu_camera() -> void:
	if portrait_layout:
		camera.look_at(Vector3(0, GameConfig.data().camera.portrait_menu_target_y, PLAYER_Z), Vector3.UP)
	else:
		camera.look_at(Vector3(0, 1.35, -7.0), Vector3.UP)

func _update_camera(delta: float) -> void:
	var viewport_size := get_viewport().get_visible_rect().size
	# Same thresholds and factors as the web edition, so portrait tracks
	# the runner's lane exactly the way the web version does.
	var lane_follow := 0.92 if viewport_size.x / maxf(viewport_size.y, 1.0) < 0.8 else 0.17
	var centre := course_root.to_global(Vector3(0, 0, PLAYER_Z))
	var runner_position := player.global_position
	var base := centre.lerp(runner_position, lane_follow)
	var high_arc_lift := maxf(0.0, runner_position.y - 2.0) * 0.55
	var camera_offset := Vector3(0, camera_base_height + runner_position.y * 0.14 + high_arc_lift - base.y, camera_back_distance).rotated(Vector3.UP, camera_heading)
	camera.position = camera.position.lerp(base + camera_offset, 1.0 - exp(-delta * (12.0 if not active_turn.is_empty() else 4.0)))
	camera.fov = lerpf(camera.fov, camera_base_fov + inverse_lerp(BASE_SPEED, MAX_SPEED, speed) * 5.0, 1.0 - exp(-delta * 2.0))
	var offset_x := 0.0
	var offset_y := 0.0
	if shake_time > 0.0:
		shake_time = maxf(0.0, shake_time - delta)
		offset_x = rng.randf_range(-0.12, 0.12) * shake_time
		offset_y = rng.randf_range(-0.09, 0.09) * shake_time
	if stumble_time > 0.0 and not reduced_motion:
		# A low tremor persists until recovery; the initial impact shake is stronger.
		var instability := 0.02 * (0.4 + 0.6 * (stumble_time / STUMBLE_DURATION))
		offset_x += rng.randf_range(-instability, instability)
		offset_y += rng.randf_range(-instability, instability) * 0.75
	if shake_time > 0.0 or stumble_time > 0.0:
		camera.h_offset = offset_x
		camera.v_offset = offset_y
	else:
		camera.h_offset = lerpf(camera.h_offset, 0.0, 1.0 - exp(-delta * 12.0))
		camera.v_offset = lerpf(camera.v_offset, 0.0, 1.0 - exp(-delta * 12.0))
	var look_offset := Vector3(0, 1.25 + runner_position.y * 0.1 + high_arc_lift - base.y, -11.0).rotated(Vector3.UP, camera_heading)
	camera.look_at(base + look_offset, Vector3.UP)

func _spawn_entity(kind: EntityScript.Kind, lane: int, z: float, height: float = SHARD_HEIGHT, length: float = 0.0, start_height: float = 0.0, turn_direction: String = "") -> Node3D:
	var entity := EntityScript.new()
	entity_root.add_child(entity)
	entity.configure(kind, lane, z, height, length, start_height, turn_direction)
	entities.append(entity)
	return entity

func _spawn_shard_line(lane: int, z: float, count: int = 4) -> void:
	for i in count:
		_spawn_entity(EntityScript.Kind.SHARD, lane, z - float(i) * 2.2)

func _spawn_jump_arc(lane: int, z: float) -> void:
	# Sample the runner's real ballistic path around the jump apex.
	for offset in BARRIER_ARC_TIME_OFFSETS:
		var time_offset := float(offset)
		var sample_time: float = PlayerScript.JUMP_APEX_TIME - time_offset
		var height: float = PLAYER_COLLECTION_HEIGHT + PlayerScript.jump_height_at(sample_time)
		_spawn_entity(EntityScript.Kind.SHARD, lane, z + time_offset * BARRIER_ARC_REFERENCE_SPEED, height)

func _spawn_barrier(lane: int, z: float = SPAWN_Z) -> void:
	_spawn_entity(EntityScript.Kind.BARRIER, lane, z)
	_spawn_jump_arc(lane, z)

func _spawn_ramp(lane: int, z: float, start_height: float, end_height: float, length: float = RAMP_LENGTH) -> void:
	_spawn_entity(EntityScript.Kind.RAMP, lane, z, end_height, length, start_height)

func _spawn_platform(lane: int, z: float, height: float = PLATFORM_HEIGHT, length: float = PLATFORM_LENGTH, with_shards: bool = true) -> void:
	_spawn_entity(EntityScript.Kind.PLATFORM, lane, z, height, length)
	if with_shards:
		var count := maxi(3, int(floorf(length)))
		for i in count:
			_spawn_entity(EntityScript.Kind.SHARD, lane, z + float(count - 1) * 0.45 - float(i) * 0.9, height + SHARD_HEIGHT)

func _spawn_hill(lane: int, z: float, height: float = PLATFORM_HEIGHT, with_shards: bool = true) -> void:
	var ramp_offset := PLATFORM_LENGTH * 0.5 + RAMP_LENGTH * 0.5
	_spawn_ramp(lane, z + ramp_offset, 0.0, height)
	_spawn_platform(lane, z, height, PLATFORM_LENGTH, with_shards)
	_spawn_ramp(lane, z - ramp_offset, height, 0.0)

func _spawn_terrace(lane: int, z: float, with_shards: bool = false) -> void:
	_spawn_ramp(lane, z + 9.75, 0.0, 0.7)
	_spawn_platform(lane, z + 5.25, 0.7, 3.0, with_shards)
	_spawn_ramp(lane, z + 0.75, 0.7, 1.4)
	_spawn_platform(lane, z - 4.5, 1.4, PLATFORM_LENGTH, with_shards)
	_spawn_ramp(lane, z - 9.75, 1.4, 0.0)

func _spawn_turn(direction: String, z: float = SPAWN_Z) -> Node3D:
	return _spawn_entity(EntityScript.Kind.TURN, 1, z, 0.0, 0.0, 0.0, direction)

func _spawn_jump_pad(lane: int, mode: String = "none", scheduled_powerup: int = -1) -> void:
	var pad_z := JUMP_PAD_Z
	var launch_speed := maxf(1.0, speed)
	var apex_z := pad_z - launch_speed * JUMP_PAD_APEX_TIME
	var with_runway := mode == "runway"
	var runway_near := pad_z - JUMP_PAD_RUNWAY_NEAR_DISTANCE
	var runway_far := runway_near - JUMP_PAD_RUNWAY_LENGTH
	_spawn_entity(EntityScript.Kind.JUMP_PAD, lane, pad_z, 0.0, JUMP_PAD_LENGTH)
	for offset in JUMP_PAD_ARC_TIME_OFFSETS:
		var time: float = JUMP_PAD_APEX_TIME - float(offset)
		var z := apex_z + float(offset) * launch_speed
		var height := PlayerScript.jump_height_at(time, JUMP_PAD_VELOCITY)
		if with_runway and time > JUMP_PAD_APEX_TIME and z <= runway_near and z >= runway_far:
			height = maxf(height, JUMP_PAD_RUNWAY_HEIGHT)
		_spawn_entity(EntityScript.Kind.SHARD, lane, z, PLAYER_COLLECTION_HEIGHT + height)
	if with_runway:
		_spawn_entity(EntityScript.Kind.RUNWAY, lane, runway_near - JUMP_PAD_RUNWAY_LENGTH * 0.5, JUMP_PAD_RUNWAY_HEIGHT, JUMP_PAD_RUNWAY_LENGTH)
		for index in JUMP_PAD_RUNWAY_TOP_SHARDS:
			_spawn_entity(EntityScript.Kind.SHARD, lane, runway_near - 4.0 - float(index) * 3.5, JUMP_PAD_RUNWAY_HEIGHT + SHARD_HEIGHT)
	elif mode == "barrier" or mode == "powerup":
		var near := pad_z - launch_speed * JUMP_PAD_BARRIER_NEAR_TIME
		var centre := near - JUMP_PAD_BARRIER_LENGTH * 0.5
		_spawn_entity(EntityScript.Kind.RUNWAY, lane, centre, JUMP_PAD_BARRIER_HEIGHT, JUMP_PAD_BARRIER_LENGTH)
		if mode == "powerup":
			var top_kind: int = scheduled_powerup if scheduled_powerup >= 0 else (EntityScript.Kind.MAGNET if rng.randi_range(0, 1) == 0 else EntityScript.Kind.BOOST)
			_spawn_entity(top_kind, lane, centre, JUMP_PAD_BARRIER_HEIGHT + JUMP_PAD_BARRIER_POWERUP_LIFT)
	_spawn_shard_line((lane + 1) % 3, pad_z + 4.0, 5)

func _spawn_pattern(pattern_override: int = -1, post_turn_exit: bool = false, include_continuation: bool = true) -> void:
	var first_new_entity := entities.size()
	var scheduled_turn := TURN_PATTERN_START + (turn_count % 3) if pattern_override < 0 and not post_turn_exit and area_transition.is_empty() and distance >= next_turn_at else -1
	if scheduled_turn >= 0:
		next_turn_at = INF
	var pattern := pattern_override if pattern_override >= 0 else (scheduled_turn if scheduled_turn >= 0 else rng.randi_range(0, (BASE_PATTERN_COUNT if post_turn_exit else STANDARD_PATTERN_COUNT) - 1))
	if pattern_override < 0 and scheduled_turn < 0 and row_index < 2:
		pattern = [0, 6, 7][row_index]
	var powerup := _powerup_for_row(row_index)
	row_index += 1
	var a := rng.randi_range(0, 2)
	var b := (a + rng.randi_range(1, 2)) % 3
	var safe := 3 - a - b
	row_terrain_extra = maxf(8.5 if pattern == 12 else 0.0, _jump_pad_terrain_extra(pattern) if not post_turn_exit else 0.0)
	match pattern:
		0: # One full firewall; read and change lane.
			_spawn_entity(EntityScript.Kind.WALL, a, SPAWN_Z)
			_spawn_shard_line(b, SPAWN_Z + 4.0, 4)
		1: # Two threats, one clean lane.
			_spawn_entity(EntityScript.Kind.WALL, a, SPAWN_Z)
			_spawn_barrier(b)
			_spawn_shard_line(safe, SPAWN_Z + 3.0, 4)
		2: # Synchronized low barriers; jump anywhere along a shard arc.
			for lane in 3:
				_spawn_barrier(lane)
		3: # Synchronized overhead trace beams; slide anywhere.
			for lane in 3:
				_spawn_entity(EntityScript.Kind.BEAM, lane, SPAWN_Z)
			_spawn_shard_line(a, SPAWN_Z + 5.0, 3)
		4: # Twin firewalls with a single opening.
			_spawn_entity(EntityScript.Kind.WALL, a, SPAWN_Z)
			_spawn_entity(EntityScript.Kind.WALL, b, SPAWN_Z)
			_spawn_shard_line(safe, SPAWN_Z + 4.0, 4)
		5: # Mixed response; safe lane remains available.
			_spawn_entity(EntityScript.Kind.BEAM, a, SPAWN_Z)
			_spawn_entity(EntityScript.Kind.WALL, b, SPAWN_Z)
			_spawn_shard_line(safe, SPAWN_Z + 3.0, 4)
		6: # Breather / data trail.
			_spawn_shard_line(a, SPAWN_Z + 4.0, 7)
		7:
			_spawn_barrier(a)
			_spawn_shard_line((a + 1) % 3, SPAWN_Z + 4.0, 4)
		8:
			_spawn_entity(EntityScript.Kind.BEAM, a, SPAWN_Z)
			_spawn_shard_line((a + 2) % 3, SPAWN_Z + 4.0, 4)
		9: # Optional low hill; the other lanes remain on the base causeway.
			_spawn_hill(a, SPAWN_Z, PLATFORM_HEIGHT)
			_spawn_shard_line(b, SPAWN_Z + 4.0, 4)
		10: # The whole causeway rises, crests, and descends without a break.
			for lane in 3:
				_spawn_hill(lane, SPAWN_Z, 1.1, lane == a)
		11: # Split-height routes introduce two elevations alongside a flat lane.
			_spawn_hill(a, SPAWN_Z, PLATFORM_HEIGHT)
			_spawn_hill(b, SPAWN_Z, 1.25, false)
			_spawn_shard_line(safe, SPAWN_Z + 4.0, 4)
		12: # A two-level terrace climbs twice before returning to ground level.
			for lane in 3:
				_spawn_terrace(lane, SPAWN_Z, lane == a)
		JUMP_PAD_PATTERN:
			_spawn_jump_pad(a)
		JUMP_PAD_RUNWAY_PATTERN:
			_spawn_jump_pad(a, "runway")
		JUMP_PAD_BARRIER_PATTERN:
			_spawn_jump_pad(a, "barrier")
		JUMP_PAD_BARRIER_POWERUP_PATTERN:
			_spawn_jump_pad(a, "powerup", powerup)
		17, 18, 19:
			_spawn_turn(["left", "right", "both"][pattern - TURN_PATTERN_START])
	if pattern <= 8 and not post_turn_exit:
		var gap_lane: int = [safe, safe, a, (a + 1) % 3, safe, safe, (a + 1) % 3, (a + 2) % 3, (a + 1) % 3][pattern]
		_spawn_shard_line(gap_lane, SPAWN_Z + 12.0, 4)
	if powerup >= 0 and pattern < TURN_PATTERN_START and pattern != JUMP_PAD_BARRIER_POWERUP_PATTERN:
		_spawn_powerup(powerup)
	if post_turn_exit:
		# Move the complete pattern together, preserving obstacle/shard/terrain alignment.
		var spawn_offset := POST_TURN_HAZARD_Z - SPAWN_Z
		for index in range(entities.size() - 1, first_new_entity - 1, -1):
			var entity := entities[index]
			if entity.kind == EntityScript.Kind.TURN:
				entities.remove_at(index)
				entity.queue_free()
			else:
				entity.position.z += spawn_offset
		_spawn_shard_line(1, POST_TURN_SAFE_SPAWN_Z, POST_TURN_RECOVERY_SHARDS)
		_spawn_post_turn_details()
		if include_continuation:
			# The regular mix is present before steering, at its normal spawn origin.
			_spawn_pattern(rng.randi_range(0, STANDARD_PATTERN_COUNT - 1), false, false)
			_spawn_post_turn_connector()

func _spawn_post_turn_connector() -> void:
	var blockers := entities.duplicate()
	for lane in 3:
		for index in POST_TURN_CONNECTOR_SHARDS_PER_LANE:
			var z := POST_TURN_CONNECTOR_Z - float(lane) * 0.7 - float(index) * POST_TURN_CONNECTOR_SPACING
			var blocked := false
			for entity in blockers:
				if entity.lane != lane:
					continue
				var separation: float = absf(entity.position.z - z)
				if entity.kind == EntityScript.Kind.RAMP or entity.kind == EntityScript.Kind.PLATFORM or entity.kind == EntityScript.Kind.JUMP_PAD or entity.kind == EntityScript.Kind.RUNWAY:
					blocked = separation <= float(entity.section_length) * 0.5 + 0.75
				elif entity.kind == EntityScript.Kind.MAGNET or entity.kind == EntityScript.Kind.BOOST:
					blocked = separation < 2.5
				elif entity.kind == EntityScript.Kind.BARRIER or entity.kind == EntityScript.Kind.BEAM or entity.kind == EntityScript.Kind.WALL:
					blocked = separation < 2.0
				elif entity.kind == EntityScript.Kind.SHARD:
					blocked = separation < 1.4
				if blocked:
					break
			if not blocked:
				var shard := _spawn_entity(EntityScript.Kind.SHARD, lane, z)
				shard.set_meta("post_turn_connector", true)

func _spawn_post_turn_details() -> void:
	# Fill the whole safe approach before the first hazard, without moving that
	# hazard closer or adding any new damaging obstacle to the exit.
	var shard_lane := rng.randi_range(0, 2)
	for lane in 3:
		_spawn_hill(lane, POST_TURN_DETAIL_HILL_Z, 1.1, lane == shard_lane)
	for lane in 3:
		_spawn_shard_line(lane, POST_TURN_DETAIL_SHARD_Z - float(lane) * 0.6, POST_TURN_DETAIL_SHARDS_PER_LANE)

func _base_row_spacing() -> float:
	var progression := clampf(inverse_lerp(BASE_SPEED, MAX_SPEED, speed), 0.0, 1.0)
	return lerpf(24.0, 17.0, progression)

func _jump_pad_row_spacing(pattern: int) -> float:
	var approach := JUMP_PAD_Z - SPAWN_Z
	if pattern == JUMP_PAD_PATTERN or pattern == JUMP_PAD_BARRIER_PATTERN or pattern == JUMP_PAD_BARRIER_POWERUP_PATTERN:
		return maxf(0.0, speed * JUMP_PAD_FLIGHT_TIME + JUMP_PAD_ROW_MARGIN - approach)
	if pattern == JUMP_PAD_RUNWAY_PATTERN:
		var runway_far := JUMP_PAD_RUNWAY_NEAR_DISTANCE + JUMP_PAD_RUNWAY_LENGTH
		var drop_time := sqrt(2.0 * JUMP_PAD_RUNWAY_HEIGHT / 30.0)
		return maxf(0.0, runway_far + speed * drop_time + JUMP_PAD_ROW_MARGIN - approach)
	return 0.0

func _jump_pad_terrain_extra(pattern: int) -> float:
	return maxf(0.0, _jump_pad_row_spacing(pattern) - _base_row_spacing())

func _schedule_next_row() -> void:
	next_row_at = distance + _base_row_spacing() + row_terrain_extra

func _next_turn_distance(from_distance: float) -> float:
	return from_distance + rng.randf_range(TURN_MIN_DISTANCE, TURN_MAX_DISTANCE)

func _next_area_distance(from_distance: float) -> float:
	return from_distance + rng.randf_range(AREA_MIN_DISTANCE, AREA_MAX_DISTANCE)

func _turn_allows(turn: String, direction: int) -> bool:
	if direction != -1 and direction != 1:
		return false
	return turn == "both" or (turn == "left" and direction == -1) or (turn == "right" and direction == 1)

func _resolve_turn(turn: String, selected_direction: int = 0, boost_active: bool = false) -> Dictionary:
	var selected := _turn_allows(turn, selected_direction)
	var fallback := -1 if turn == "left" else 1 if turn == "right" or turn == "both" else 0
	var automatic := not selected and boost_active and fallback != 0
	return {
		"valid": selected or automatic,
		"direction": selected_direction if selected else fallback if automatic else 0,
		"automatic": automatic,
	}

func _powerup_for_row(row: int) -> int:
	if row <= 0 or row % POWERUP_ROW_INTERVAL != 0:
		return -1
	var pickup_index := int(row / POWERUP_ROW_INTERVAL) - 1
	return EntityScript.Kind.MAGNET if pickup_index % 2 == 0 else EntityScript.Kind.BOOST

func _spawn_powerup(powerup: int) -> void:
	var has_terrain := entities.any(func(entity): return is_instance_valid(entity) and (entity.kind == EntityScript.Kind.RAMP or entity.kind == EntityScript.Kind.PLATFORM or entity.kind == EntityScript.Kind.JUMP_PAD or entity.kind == EntityScript.Kind.RUNWAY))
	var z := SPAWN_Z + (TERRAIN_POWERUP_Z_OFFSET if has_terrain else POWERUP_Z_OFFSET)
	var preferred := rng.randi_range(0, 2)
	for avoid_walls in [true, false]:
		for offset in 3:
			var candidate := (preferred + offset) % 3
			var occupied := false
			for entity in entities:
				if not is_instance_valid(entity) or entity.lane != candidate:
					continue
				var overlaps := absf(entity.position.z - z) < 2.5
				var firewall_lane: bool = avoid_walls and entity.kind == EntityScript.Kind.WALL and absf(entity.position.z - SPAWN_Z) < 1.0
				if overlaps or firewall_lane:
					occupied = true
					break
			if not occupied:
				_spawn_entity(powerup, candidate, z, SHARD_HEIGHT)
				return

func _lane_for_x(x: float) -> int:
	return clampi(int(roundf((x + 2.8) / 2.8)), 0, 2)

func _surface_height_at(entity: Node3D, travel: float = 0.0) -> float:
	if entity.kind != EntityScript.Kind.RAMP:
		return entity.section_height
	var near_edge: float = entity.position.z + travel + entity.section_length * 0.5
	var progress := clampf((near_edge - PLAYER_Z) / entity.section_length, 0.0, 1.0)
	return lerpf(entity.section_start_height, entity.section_height, progress)

func _support_height_at(current_y: float, travel: float = 0.0) -> float:
	var lane := _lane_for_x(player.position.x)
	var support := 0.0
	for entity in entities:
		if not is_instance_valid(entity) or entity.lane != lane:
			continue
		if entity.kind != EntityScript.Kind.RAMP and entity.kind != EntityScript.Kind.PLATFORM and entity.kind != EntityScript.Kind.JUMP_PAD and entity.kind != EntityScript.Kind.RUNWAY:
			continue
		if absf(entity.position.z + travel - PLAYER_Z) > entity.section_length * 0.5:
			continue
		var surface := _surface_height_at(entity, travel)
		if current_y >= surface - GROUND_SNAP_DISTANCE:
			support = maxf(support, surface)
	return support

func _hits_raised_platform_side(lane: int) -> bool:
	for entity in entities:
		if not is_instance_valid(entity) or (entity.kind != EntityScript.Kind.PLATFORM and entity.kind != EntityScript.Kind.RUNWAY) or entity.lane != lane:
			continue
		if absf(entity.position.z - PLAYER_Z) > entity.section_length * 0.5:
			continue
		if player.position.y < entity.section_height - 0.12:
			return true
	return false

func _update_entities(travel: float, delta: float) -> void:
	for i in range(entities.size() - 1, -1, -1):
		var entity := entities[i]
		if not is_instance_valid(entity):
			entities.remove_at(i)
			continue
		var previous_z := entity.position.z
		entity.advance(travel, delta)
		if entity.kind == EntityScript.Kind.SHARD and magnet_time > 0.0:
			var distance_ahead: float = PLAYER_Z - entity.position.z
			if distance_ahead >= 0.0 and distance_ahead <= MAGNET_RANGE:
				# Home on the runner's chest in all three axes: pulling only X/Y
				# lined shards up in the player's lane instead of onto the body.
				# The chest is a global bone position while shards live in course
				# space, and a junction rotates the course root by 90 degrees;
				# converting keeps the pull identical from any heading.
				var offset: Vector3 = entity_root.to_local(player.magnet_target()) - entity.position
				if offset.length() < MAGNET_COLLECT_RADIUS:
					# _collect_shard() deactivates and frees the entity itself.
					_collect_shard(entity)
					entities.remove_at(i)
					continue
				var pull := 1.0 - exp(-delta * MAGNET_PULL)
				entity.position += offset * pull
		if not entity.active:
			entities.remove_at(i)
			entity.queue_free()
			continue
		var dz := absf(entity.position.z - PLAYER_Z)
		var dx := absf(entity.position.x - player.position.x)
		if (entity.kind == EntityScript.Kind.PLATFORM or entity.kind == EntityScript.Kind.RUNWAY) and not entity.passed:
			var near_edge: float = entity.position.z + entity.section_length * 0.5
			var crossed_near_edge: bool = previous_z + entity.section_length * 0.5 <= PLAYER_Z and near_edge >= PLAYER_Z
			if crossed_near_edge:
				entity.passed = true
				var hit_side: bool = dx < 1.02 and player.position.y < entity.section_height - 0.12
				if hit_side and boost_time <= 0.0 and not player.invulnerable:
					_handle_obstacle_hit()
					if state != State.RUNNING:
						return
		if entity.kind == EntityScript.Kind.TURN:
			var previous_barrier_z := previous_z - TURN_BARRIER_OFFSET
			var barrier_z: float = entity.position.z - TURN_BARRIER_OFFSET
			var crossed_barrier: bool = previous_barrier_z <= PLAYER_Z and barrier_z >= PLAYER_Z
			var reached_center: bool = entity.position.z + TURN_CENTER_OFFSET >= PLAYER_Z
			var result := _resolve_turn(entity.turn_direction, entity.selected_turn, boost_time > 0.0)
			if reached_center and result.valid and not entity.passed:
				entity.passed = true
				_begin_turn(result.direction, entity, result.automatic)
				return
			# Without Boost, invalid or missing input still meets the real barrier.
			# A late valid selection before impact turns instead of being ignored.
			if crossed_barrier and not entity.passed:
				end_run()
				hud.show_toast("BARRIER IMPACT // SIGNAL LOST", 1.8)
				return
			continue
		if entity.kind == EntityScript.Kind.JUMP_PAD:
			var crossed_player: bool = previous_z <= PLAYER_Z and entity.position.z >= PLAYER_Z
			if crossed_player and not entity.passed:
				entity.passed = true
				if dx < 1.02 and player.position.y <= 0.35:
					player.launch(JUMP_PAD_VELOCITY)
					hud.show_toast("LAUNCH // HIGH ARC", 1.2)
					_spawn_pickup_burst(player.position + Vector3(0, 0.2, 0), Color("67ffac"))
			continue
		var collectible: bool = entity.kind == EntityScript.Kind.SHARD or entity.kind == EntityScript.Kind.MAGNET or entity.kind == EntityScript.Kind.BOOST
		if collectible:
			if dz < 0.95 and dx < 0.9 and absf((player.position.y + 1.1) - entity.position.y) < 1.5:
				if entity.kind == EntityScript.Kind.SHARD:
					_collect_shard(entity)
				else:
					_collect_powerup(entity)
				entities.remove_at(i)
			continue
		if dz < 0.72 and dx < 1.02 and not entity.passed:
			entity.passed = true
			var collision := false
			match entity.kind:
				EntityScript.Kind.BARRIER:
					collision = player.position.y < 0.82
				EntityScript.Kind.BEAM:
					collision = not player.is_sliding()
				EntityScript.Kind.WALL:
					collision = true
			if collision and boost_time > 0.0:
				_smash_obstacle(entity)
				entities.remove_at(i)
				continue
			if collision and not player.invulnerable:
				_handle_obstacle_hit()
				if state != State.RUNNING:
					return

func _collect_shard(entity: Node3D) -> void:
	var burst_position := entity.position
	shards += 1
	total_shards += 1
	entity.deactivate()
	entity.queue_free()
	_spawn_pickup_burst(burst_position)
	audio.play("pickup")
	hud.pickup()
	if shards % 10 == 0:
		hud.show_toast("DATA CHAIN  × %02d" % shards, 1.2)

func _collect_powerup(entity: Node3D) -> void:
	var burst_position := entity.position
	var is_magnet: bool = entity.kind == EntityScript.Kind.MAGNET
	Diagnostics.note(("magnet_on" if is_magnet else "boost_on") + " distance=%d" % int(distance))
	if is_magnet:
		magnet_time = MAGNET_DURATION
	else:
		boost_time = BOOST_DURATION
	speed = minf(MAX_SPEED, BASE_SPEED + distance * 0.0075) * (BOOST_MULTIPLIER if boost_time > 0.0 else 1.0)
	player.update_powerup_effects(0.0, magnet_time > 0.0, boost_time > 0.0, reduced_motion)
	entity.deactivate()
	entity.queue_free()
	_spawn_pickup_burst(burst_position, Color("59ddff") if is_magnet else Color("ffbd59"))
	audio.play("powerup")
	hud.impact()
	hud.show_toast("MAGNET // DATA ATTRACTION" if is_magnet else "BOOST // OVERCLOCK + INVULNERABLE", 1.8)
	hud.update_stats(score, int(distance), shards, speed, stumble_time, magnet_time, boost_time)

func _smash_obstacle(entity: Node3D) -> void:
	var burst_position := entity.position + Vector3(0, 1.0, 0)
	smashed_obstacles += 1
	entity.deactivate()
	entity.queue_free()
	_spawn_pickup_burst(burst_position, Color("ffbd59"))
	audio.play("smash")

func _spawn_pickup_burst(pos: Vector3, tint: Color = Color("67ffac")) -> void:
	var particles := CPUParticles3D.new()
	particles.position = pos
	particles.amount = 16
	particles.lifetime = 0.45
	particles.one_shot = true
	particles.explosiveness = 0.95
	particles.direction = Vector3(0, 1, 0)
	particles.spread = 180.0
	particles.gravity = Vector3(0, -3, 0)
	particles.initial_velocity_min = 1.2
	particles.initial_velocity_max = 3.4
	particles.scale_amount_min = 0.025
	particles.scale_amount_max = 0.07
	particles.color = tint
	var mesh := BoxMesh.new()
	mesh.size = Vector3.ONE
	var material := StandardMaterial3D.new()
	material.albedo_color = tint.lightened(0.3)
	material.emission_enabled = true
	material.emission = tint
	material.emission_energy_multiplier = 3.0
	material.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	mesh.material = material
	particles.mesh = mesh
	entity_root.add_child(particles)
	particles.emitting = true
	particles.finished.connect(particles.queue_free)

func _clear_entities() -> void:
	if not active_turn.is_empty():
		var active_entity: Node3D = active_turn.entity
		if is_instance_valid(active_entity):
			active_entity.queue_free()
		active_turn = {}
	for entity in entities:
		if is_instance_valid(entity):
			entity.queue_free()
	entities.clear()
	player.turn_yaw = 0.0
	world.set_forward_limit(null)
	for child in entity_root.get_children():
		if child is CPUParticles3D:
			child.queue_free()

func _move_lane(direction: int) -> void:
	if state != State.RUNNING or not active_turn.is_empty():
		return
	for entity in entities:
		if not is_instance_valid(entity) or entity.kind != EntityScript.Kind.TURN or entity.passed:
			continue
		if entity.position.z - TURN_BARRIER_OFFSET >= PLAYER_Z - TURN_INPUT_DISTANCE and entity.position.z - TURN_BARRIER_OFFSET <= PLAYER_Z + 0.75:
			entity.selected_turn = direction
			hud.show_toast(("LEFT" if direction < 0 else "RIGHT") + " PATH // SELECTED", 0.9)
			audio.play("move")
			return
	# Course boundaries are not ordinary obstacles: Boost cannot excuse driving
	# beyond the causeway. Keep the runner in its current lane on every edge hit.
	if (direction < 0 and player.lane <= 0) or (direction > 0 and player.lane >= 2):
		_handle_obstacle_hit()
		return
	var previous: int = player.lane
	player.move(direction)
	if previous == player.lane:
		return
	if boost_time <= 0.0 and not player.invulnerable and _hits_raised_platform_side(player.lane):
		_handle_obstacle_hit()
		return
	audio.play("move")

func _jump() -> void:
	if state == State.RUNNING:
		player.jump()

func _slide() -> void:
	if state == State.RUNNING:
		player.slide()

func _unhandled_input(event: InputEvent) -> void:
	if event is InputEventKey and event.echo:
		return
	if event.is_action_pressed("pause"):
		if state == State.RUNNING:
			pause_run()
		elif state == State.PAUSED:
			resume_run()
		get_viewport().set_input_as_handled()
		return
	if event is InputEventKey and event.pressed:
		if event.physical_keycode == KEY_ENTER:
			if state == State.MENU or state == State.GAME_OVER:
				start_run()
			elif state == State.PAUSED:
				resume_run()
			return
		if event.physical_keycode == KEY_R and state != State.MENU:
			start_run()
			return
	if state != State.RUNNING:
		return
	if event.is_action_pressed("move_left"):
		_move_lane(-1)
	elif event.is_action_pressed("move_right"):
		_move_lane(1)
	elif event.is_action_pressed("jump"):
		_jump()
	elif event.is_action_pressed("slide"):
		_slide()
	if event is InputEventScreenTouch:
		if event.pressed:
			swipe_start = event.position
			swipe_active = true
		elif swipe_active:
			_handle_swipe(event.position - swipe_start)
			swipe_active = false
	elif event is InputEventScreenDrag and swipe_active:
		var difference: Vector2 = event.position - swipe_start
		if difference.length() > float(GameConfig.data().input.swipe_drag_threshold):
			_handle_swipe(difference)
			swipe_active = false

func _handle_swipe(difference: Vector2) -> void:
	if difference.length() < float(GameConfig.data().input.swipe_release_threshold):
		return
	if absf(difference.x) > absf(difference.y):
		_move_lane(1 if difference.x > 0 else -1)
	else:
		if difference.y < 0:
			_jump()
		else:
			_slide()

func _toggle_sound() -> void:
	sound_enabled = not sound_enabled
	audio.enabled = sound_enabled
	hud.set_sound(sound_enabled)
	audio.play("click")
	_save()

func _toggle_motion() -> void:
	reduced_motion = not reduced_motion
	world.reduced_motion = reduced_motion
	hud.set_reduced_motion(reduced_motion)
	_save()

func _load_save() -> void:
	if test_mode:
		return
	var config := ConfigFile.new()
	if config.load(save_path) == OK:
		best_score = int(config.get_value("progress", "best_score", 0))
		total_shards = int(config.get_value("progress", "total_shards", 0))
		sound_enabled = bool(config.get_value("settings", "sound", true))
		reduced_motion = bool(config.get_value("settings", "reduced_motion", false))
		var entry := GameConfig.character(str(config.get_value("progress", "character", "operative")))
		selected_character = entry.id if GameConfig.is_unlocked(entry, total_shards, best_score) else "operative"

func _save() -> void:
	if test_mode:
		return
	var config := ConfigFile.new()
	config.set_value("progress", "best_score", best_score)
	config.set_value("progress", "total_shards", total_shards)
	config.set_value("progress", "character", selected_character)
	config.set_value("settings", "sound", sound_enabled)
	config.set_value("settings", "reduced_motion", reduced_motion)
	config.save(save_path)

func _notification(what: int) -> void:
	if what == NOTIFICATION_APPLICATION_FOCUS_OUT and state == State.RUNNING and not test_mode:
		pause_run()
	elif what == NOTIFICATION_APPLICATION_FOCUS_IN:
		# The device may have been rotated while the app was in the
		# background (or still on the boot splash); re-read the screen
		# orientation so the layout is right on the very next frame.
		_detect_layout()

func _assert_shard_placement() -> void:
	for solid in entities:
		if not is_instance_valid(solid):
			continue
		if solid.kind != EntityScript.Kind.BARRIER and solid.kind != EntityScript.Kind.WALL:
			continue
		var solid_half_depth := 0.31 if solid.kind == EntityScript.Kind.BARRIER else 0.37
		var solid_top := 1.05 if solid.kind == EntityScript.Kind.BARRIER else 3.02
		for shard in entities:
			if not is_instance_valid(shard) or shard.kind != EntityScript.Kind.SHARD or shard.lane != solid.lane:
				continue
			if absf(shard.position.z - solid.position.z) <= solid_half_depth + 0.43:
				assert(shard.position.y - 0.75 >= solid_top or shard.position.y + 0.75 <= 0.0, "Shard intersects a non-slidable solid")
		if solid.kind == EntityScript.Kind.BARRIER:
			for offset in BARRIER_ARC_TIME_OFFSETS:
				var time_offset := float(offset)
				var expected_z: float = solid.position.z + time_offset * BARRIER_ARC_REFERENCE_SPEED
				var expected_height: float = PLAYER_COLLECTION_HEIGHT + PlayerScript.jump_height_at(PlayerScript.JUMP_APEX_TIME - time_offset)
				var matches := 0
				for shard in entities:
					if is_instance_valid(shard) and shard.kind == EntityScript.Kind.SHARD and shard.lane == solid.lane and absf(shard.position.z - expected_z) < 0.001:
						matches += 1
						assert(is_equal_approx(shard.position.y, expected_height), "Barrier arc shard does not match the ballistic jump")
				assert(matches == 1, "Barrier must have exactly one shard at each arc point")

func _assert_barrier_arc_collectible() -> void:
	for run_speed in [BASE_SPEED, BARRIER_ARC_REFERENCE_SPEED, MAX_SPEED]:
		for offset in BARRIER_ARC_TIME_OFFSETS:
			var time_offset := float(offset)
			var seconds_from_apex: float = absf(time_offset * BARRIER_ARC_REFERENCE_SPEED / float(run_speed))
			var player_center: float = PLAYER_COLLECTION_HEIGHT + PlayerScript.jump_height_at(PlayerScript.JUMP_APEX_TIME - seconds_from_apex)
			var shard_height: float = PLAYER_COLLECTION_HEIGHT + PlayerScript.jump_height_at(PlayerScript.JUMP_APEX_TIME - time_offset)
			assert(absf(player_center - shard_height) < 0.55, "Five-shard arc must be collectible in one jump at every speed")
	assert(PlayerScript.jump_height_at(PlayerScript.JUMP_APEX_TIME) > 0.82)

func _sample_skeletal_pose() -> Dictionary:
	# Test actual imported joints and CPU-skinned vertices. Animation names and
	# clocks cannot detect a clip whose every keyframe is the bind pose.
	var rotations := PackedFloat32Array()
	for bone_name in ["l leg_047", "r leg_051", "l knee_048", "r knee_052", "l arm_028", "r arm_09"]:
		var bone_index: int = player.skeleton.find_bone(bone_name)
		assert(bone_index >= 0)
		var rotation: Quaternion = player.skeleton.get_bone_pose_rotation(bone_index)
		for component in [rotation.x, rotation.y, rotation.z, rotation.w]:
			rotations.append(component)
	var vertices := PackedFloat32Array()
	var source: MeshInstance3D = player.torso
	assert(source.skin != null, "Motion probe must sample the animated torso/limb skin")
	var arrays: Array = player.mesh_arrays[source.get_instance_id()]
	var count: int = arrays[Mesh.ARRAY_VERTEX].size()
	for index in [0, count / 4, count / 2, count * 3 / 4, count - 1]:
		var point: Vector3 = player.visual.to_local(player._skin_world_point(source, index))
		vertices.append(point.x)
		vertices.append(point.y)
		vertices.append(point.z)
	return {"rotations": rotations, "vertices": vertices}

func _sample_delta(a: Dictionary, b: Dictionary, channel: String) -> float:
	var first: PackedFloat32Array = a[channel]
	var second: PackedFloat32Array = b[channel]
	var maximum := 0.0
	for index in first.size():
		maximum = maxf(maximum, absf(first[index] - second[index]))
	return maximum

func _sample_motion(frames: Array[Dictionary], channel: String) -> float:
	var maximum := 0.0
	for index in range(1, frames.size()):
		maximum = maxf(maximum, _sample_delta(frames[0], frames[index], channel))
	return maximum

func _run_smoke_test() -> void:
	# Exercises actual game state without requiring a window or input device.
	assert(ProjectSettings.get_setting("application/config/name") == "NEONFINITY")
	await get_tree().physics_frame
	# Menu turning is covered by parity_test; isolate the gameplay fixture.
	player.set_menu_presentation(false)
	player.menu_yaw = 0.0
	start_run()
	assert(state == State.RUNNING)
	assert(player.enabled)
	assert(player.imported, "The bundled cyberpunk GLB replaces the procedural runner")
	assert(player.asset_name == "cyberpunk_runner_animated.glb" and player.authored_animation)
	assert(player.head.mesh is ArrayMesh and player.torso.mesh is ArrayMesh)
	assert(player.hood.visible and player.head.visible)
	assert(player.visor.visible and player.backpack.visible)
	assert(player.gear_panels.size() >= 4)
	var torso_material := player.torso.get_active_material(0) as StandardMaterial3D
	assert(torso_material.roughness >= 0.9 and torso_material.metallic <= 0.45)
	assert(player.model_meshes.size() == 9 and player.skinned_mesh_count == 6)
	assert(player.skeleton_bone_count == 56 and player.model_triangles == 24500)
	# CPU skin sampling must use the cached arrays without reading the mesh
	# back from the GPU. Detach it briefly so an eager readback fails here.
	var cached_source: MeshInstance3D = player.model_meshes[0]
	var cached_point: Vector3 = player._skin_world_point(cached_source, 0)
	var cached_mesh: Mesh = cached_source.mesh
	cached_source.mesh = null
	var detached_point: Vector3 = player._skin_world_point(cached_source, 0)
	cached_source.mesh = cached_mesh
	assert(cached_point.is_equal_approx(detached_point), "Skin sampling uses cached CPU arrays")
	assert(is_equal_approx(player.RUNNER_HEIGHT, 2.75 * 0.75))
	assert(absf(player.model_height - player.RUNNER_HEIGHT) < 0.0001)
	var model_bounds: AABB = player._imported_bounds(true)
	# Normalization uses MenuIdle like the web; the gameplay Idle can shift
	# slightly within its breathing pose. The menu's exact bounds are tested separately.
	assert(absf(model_bounds.position.y) < 0.12, "Idle keeps evaluated feet near the ground: %s" % model_bounds)
	assert(absf(model_bounds.get_center().x) < 0.12 and absf(model_bounds.get_center().z) < 0.12)
	for clip in ["Idle", "Run", "Jump", "SlideLeft", "SlideRight"]:
		assert(player.animation_player.has_animation(clip))
		assert(player.animation_player.get_animation(clip).get_track_count() >= 52,
			"%s retains all authored full-body channels (Godot may expand tracks)" % clip)
	assert(absf(player.animation_player.get_animation("Run").length - 0.633333) < 0.0001)
	assert(player.animation_name == "Idle" and not player.procedural_root.visible)
	var idle_skeletal_sample := _sample_skeletal_pose()
	player.invulnerable = true
	next_row_at = 100000.0
	var run_skeletal_samples: Array[Dictionary] = []
	for i in 45:
		await get_tree().physics_frame
		if player.animation_name == "Run" and player.animation_player.current_animation_position > 0.12:
			run_skeletal_samples.append(_sample_skeletal_pose())
	assert(run_skeletal_samples.size() >= 4)
	assert(_sample_motion(run_skeletal_samples, "rotations") > 0.05,
		"Run must rotate the imported skeleton instead of replaying rest-pose tracks")
	assert(_sample_motion(run_skeletal_samples, "vertices") > 0.005,
		"Run must deform actual skinned vertices independently of root motion")
	assert(player.skeleton.find_bone("l hand_030") >= 0 and player.skeleton.find_bone("r hand_011") >= 0)
	assert(player.skeleton.find_bone("l foot_049") >= 0 and player.skeleton.find_bone("r foot_053") >= 0)
	assert(world.glyph_streams.size() == 192)
	assert(world.rain_maps.size() == 18)
	for chunk in world.chunks:
		var track: Node3D = chunk.get_meta("track")
		assert(track.get_child_count() == 4 and chunk.get_child_count() <= 4)
		var road_boxes := 0
		for batch in track.get_children():
			road_boxes += batch.multimesh.instance_count
		assert(road_boxes == 31, "All track boxes survive batching")
	var stream_count := 0
	for rain in world.rain_maps:
		stream_count += rain.batch.instance_count
	assert(stream_count == world.glyph_streams.size())
	_assert_shard_placement() # Authored opening, including its centre barrier arc.
	_assert_barrier_arc_collectible()
	_move_lane(-1)
	assert(player.lane == 0)
	_move_lane(1)
	assert(player.lane == 1)
	_jump()
	assert(player.vertical_velocity > 0.0)
	player.invulnerable = true
	next_row_at = 100000.0 # Keep the long animation fixture clear of random vertical rows.
	for i in 8:
		await get_tree().physics_frame
	assert(player.position.y > 0.1)
	assert(player.left_leg.rotation.x < -0.5 and player.right_leg.rotation.x > 0.5)
	assert(absf(player.left_leg.rotation.x + player.right_leg.rotation.x) < 0.06)
	assert(absf(player.left_leg.rotation.z) < 0.05 and absf(player.right_leg.rotation.z) < 0.05)
	assert(player.left_knee.rotation.x < player.right_knee.rotation.x - 0.3)
	assert(player.left_knee.rotation.x < -0.45 and player.right_knee.rotation.x > -0.3)
	assert(player.left_elbow.rotation.x > 0.3 and player.right_elbow.rotation.x > 0.3)
	assert(player.animation_name == "Jump", "The imported skeletal jump clip is active")
	var jump_skeletal_sample := _sample_skeletal_pose()
	assert(_sample_delta(jump_skeletal_sample, idle_skeletal_sample, "rotations") > 0.05,
		"Jump must change actual imported joint rotations while airborne")
	assert(_sample_delta(jump_skeletal_sample, idle_skeletal_sample, "vertices") > 0.005,
		"Jump must deform the imported skin instead of translating a rest-pose mesh")
	assert(player.visual.rotation.x < 0.0) # Natural forward lean, distinct from the reclined slide.
	for i in 600:
		await get_tree().physics_frame
	assert(absf(player.left_leg.rotation.z) < 0.05 and absf(player.right_leg.rotation.z) < 0.05)
	assert(absf(player.left_leg.rotation.x) < 0.68 and absf(player.right_leg.rotation.x) < 0.68)
	assert(distance > 100.0)
	_spawn_pattern(6)
	assert(entities.size() > 0)
	pause_run()
	var paused_distance := distance
	for i in 10:
		await get_tree().physics_frame
	assert(is_equal_approx(distance, paused_distance))
	resume_run()
	assert(state == State.RUNNING)
	# Audit every procedural pattern through the actual native spawn path.
	for pattern in PATTERN_COUNT:
		_clear_entities()
		_spawn_pattern(pattern)
		_assert_shard_placement()
		if pattern >= 9 and pattern <= 12:
			assert(entities.any(func(entity): return entity.kind == EntityScript.Kind.RAMP))
			assert(entities.all(func(entity): return entity.kind != EntityScript.Kind.RAMP or (entity.section_start_height >= 0.0 and entity.section_height >= 0.0)))
		if pattern == JUMP_PAD_PATTERN:
			assert(entities.filter(func(entity): return entity.kind == EntityScript.Kind.JUMP_PAD).size() == 1)
			assert(entities.filter(func(entity): return entity.kind == EntityScript.Kind.SHARD and entity.position.y > 5.0).size() == 9)
			assert(entities.all(func(entity): return entity.kind != EntityScript.Kind.RUNWAY))
		if pattern == JUMP_PAD_RUNWAY_PATTERN:
			assert(entities.filter(func(entity): return entity.kind == EntityScript.Kind.JUMP_PAD).size() == 1)
			assert(entities.filter(func(entity): return entity.kind == EntityScript.Kind.RUNWAY).size() == 1)
			assert(entities.filter(func(entity): return entity.kind == EntityScript.Kind.SHARD and entity.position.y > 5.0).size() >= 16)
		if pattern == JUMP_PAD_BARRIER_PATTERN or pattern == JUMP_PAD_BARRIER_POWERUP_PATTERN:
			assert(entities.filter(func(entity): return entity.kind == EntityScript.Kind.JUMP_PAD).size() == 1)
			var short_barriers := entities.filter(func(entity): return entity.kind == EntityScript.Kind.RUNWAY)
			assert(short_barriers.size() == 1)
			assert(is_equal_approx(short_barriers[0].section_height, JUMP_PAD_BARRIER_HEIGHT))
			assert(is_equal_approx(short_barriers[0].section_length, JUMP_PAD_BARRIER_LENGTH))
			var top_pickups := entities.filter(func(entity): return (entity.kind == EntityScript.Kind.MAGNET or entity.kind == EntityScript.Kind.BOOST) and entity.position.y > JUMP_PAD_BARRIER_HEIGHT)
			assert(top_pickups.size() == (1 if pattern == JUMP_PAD_BARRIER_POWERUP_PATTERN else 0))
			if not top_pickups.is_empty():
				assert(is_equal_approx(top_pickups[0].position.y, JUMP_PAD_BARRIER_HEIGHT + JUMP_PAD_BARRIER_POWERUP_LIFT))
				assert(top_pickups[0].lane == short_barriers[0].lane)
				assert(is_equal_approx(top_pickups[0].position.z, short_barriers[0].position.z))
		if pattern >= TURN_PATTERN_START:
			assert(entities.size() == 1 and entities[0].kind == EntityScript.Kind.TURN)
			assert(entities[0].turn_direction == ["left", "right", "both"][pattern - TURN_PATTERN_START])

	# A real pad launches without input and collects its full high arc.
	start_run()
	_clear_entities()
	next_row_at = 100000.0
	next_turn_at = INF
	next_area_at = INF
	player.position = Vector3(0, 0, PLAYER_Z)
	player.lane = 1
	player.invulnerable = false
	_spawn_entity(EntityScript.Kind.JUMP_PAD, 1, PLAYER_Z, 0.0, JUMP_PAD_LENGTH)
	for offset in JUMP_PAD_ARC_TIME_OFFSETS:
		var time: float = JUMP_PAD_APEX_TIME - float(offset)
		var height := PlayerScript.jump_height_at(time, JUMP_PAD_VELOCITY)
		_spawn_entity(EntityScript.Kind.SHARD, 1, PLAYER_Z - speed * time, PLAYER_COLLECTION_HEIGHT + height)
	var launch_started := false
	var launch_max_y := 0.0
	var launch_returned := false
	for i in 180:
		await get_tree().physics_frame
		launch_started = launch_started or (not player.grounded and player.vertical_velocity > 10.0)
		launch_max_y = maxf(launch_max_y, player.position.y)
		if launch_started and launch_max_y > 6.0 and player.grounded:
			launch_returned = true
			break
	assert(launch_started and launch_max_y > 6.2, "The native pad automatically reaches its high arc")
	assert(shards == JUMP_PAD_ARC_TIME_OFFSETS.size(), "The native high arc collects all nine shards")
	assert(launch_returned and state == State.RUNNING)

	# Its occasional high-barrier variant supports running and a safe final drop.
	start_run()
	_clear_entities()
	next_row_at = 100000.0
	next_turn_at = INF
	next_area_at = INF
	player.position = Vector3(0, 0, PLAYER_Z)
	player.lane = 1
	player.invulnerable = false
	var runway_near := PLAYER_Z - JUMP_PAD_RUNWAY_NEAR_DISTANCE
	var runway_far := runway_near - JUMP_PAD_RUNWAY_LENGTH
	_spawn_entity(EntityScript.Kind.JUMP_PAD, 1, PLAYER_Z, 0.0, JUMP_PAD_LENGTH)
	_spawn_entity(EntityScript.Kind.RUNWAY, 1, runway_near - JUMP_PAD_RUNWAY_LENGTH * 0.5, JUMP_PAD_RUNWAY_HEIGHT, JUMP_PAD_RUNWAY_LENGTH)
	for offset in JUMP_PAD_ARC_TIME_OFFSETS:
		var time: float = JUMP_PAD_APEX_TIME - float(offset)
		var z := PLAYER_Z - speed * time
		var height := PlayerScript.jump_height_at(time, JUMP_PAD_VELOCITY)
		if time > JUMP_PAD_APEX_TIME and z <= runway_near and z >= runway_far:
			height = maxf(height, JUMP_PAD_RUNWAY_HEIGHT)
		_spawn_entity(EntityScript.Kind.SHARD, 1, z, PLAYER_COLLECTION_HEIGHT + height)
	for index in JUMP_PAD_RUNWAY_TOP_SHARDS:
		_spawn_entity(EntityScript.Kind.SHARD, 1, runway_near - 4.0 - float(index) * 3.5, JUMP_PAD_RUNWAY_HEIGHT + SHARD_HEIGHT)
	var runway_frames := 0
	var runway_max_y := 0.0
	var returned_ground := false
	for i in 300:
		await get_tree().physics_frame
		runway_max_y = maxf(runway_max_y, player.position.y)
		if player.grounded and absf(player.position.y - JUMP_PAD_RUNWAY_HEIGHT) < 0.001:
			runway_frames += 1
		if runway_frames > 0 and player.grounded and absf(player.position.y) < 0.001:
			returned_ground = true
			break
	assert(runway_max_y > 6.2 and runway_frames >= 10, "The native runner lands and keeps running on the high barrier")
	assert(returned_ground and state == State.RUNNING and stumble_time == 0.0, "The native runway clears its near edge and returns safely to ground")
	assert(shards >= 12, "Native high-arc and runway-top shards are collectible")

	# The generated short variant is jumped over and carries a collectible Boost.
	start_run()
	_clear_entities()
	next_row_at = 100000.0
	next_turn_at = INF
	next_area_at = INF
	player.position = Vector3(0, 0, PLAYER_Z)
	player.lane = 1
	player.invulnerable = false
	_spawn_jump_pad(1, "powerup", EntityScript.Kind.BOOST)
	for entity in entities:
		entity.position.z += PLAYER_Z - JUMP_PAD_Z
	var short_launch_started := false
	var short_max_y := 0.0
	var short_overlap_frames := 0
	var short_minimum_clearance := INF
	var short_landed_on_top := false
	var short_crossed := false
	var short_boost_collected := false
	var short_returned := false
	for i in 240:
		await get_tree().physics_frame
		short_launch_started = short_launch_started or (not player.grounded and player.vertical_velocity > 10.0)
		short_max_y = maxf(short_max_y, player.position.y)
		short_boost_collected = short_boost_collected or boost_time > 5.5
		for entity in entities:
			if not is_instance_valid(entity) or entity.kind != EntityScript.Kind.RUNWAY:
				continue
			var near: float = entity.position.z + entity.section_length * 0.5
			var far: float = entity.position.z - entity.section_length * 0.5
			if near >= PLAYER_Z and far <= PLAYER_Z:
				short_overlap_frames += 1
				short_minimum_clearance = minf(short_minimum_clearance, player.position.y - JUMP_PAD_BARRIER_HEIGHT)
				short_landed_on_top = short_landed_on_top or (player.grounded and absf(player.position.y - JUMP_PAD_BARRIER_HEIGHT) < 0.001)
			if far > PLAYER_Z + 0.8:
				short_crossed = true
		if short_launch_started and short_crossed and player.grounded and absf(player.position.y) < 0.001:
			short_returned = true
			break
	assert(short_launch_started and short_max_y > 6.2, "The short-barrier fixture uses the real automatic launch")
	assert(short_overlap_frames > 0 and short_minimum_clearance > 0.35, "The native runner jumps over the short tall barrier")
	assert(not short_landed_on_top, "The short variant does not require landing on its top")
	assert(short_boost_collected, "The native runner collects the elevated Boost during the same jump")
	assert(short_returned and state == State.RUNNING and stumble_time == 0.0, "Boost acceleration preserves short-barrier clearance and a safe landing")
	assert(shards >= 4, "The generated ascending launch-arc shards remain collectible")
	boost_time = 0.0

	# A barrier must be survivable at jump height.
	_clear_entities()
	player.invulnerable = false
	player.position = Vector3(0, 1.0, PLAYER_Z)
	player.lane = 1
	player.vertical_velocity = 0.0
	player.slide_time = 0.0
	_spawn_entity(EntityScript.Kind.BARRIER, 1, PLAYER_Z)
	await get_tree().physics_frame
	await get_tree().physics_frame
	assert(state == State.RUNNING)
	# An overhead beam must be survivable while sliding.
	_clear_entities()
	player.lane = 0
	player.position = Vector3(-2.8, 0, PLAYER_Z)
	player.slide()
	_spawn_entity(EntityScript.Kind.BEAM, 0, PLAYER_Z)
	await get_tree().physics_frame
	await get_tree().physics_frame
	assert(state == State.RUNNING)
	_clear_entities()
	for i in 12:
		await get_tree().physics_frame
	# The authored slide reclines onto the lane itself, so presentation tilt stays neutral.
	assert(absf(player.visual.rotation.x) < 0.1)
	# The accepted right-directed clip drives both lanes; the left lane mirrors the
	# model, which is an exact mirror image rather than a second animation.
	assert(player.animation_name == "SlideRight")
	assert(player.head_pivot.rotation.x < -1.2) # Head tucked forward.
	assert(player.slide_direction == -1)
	assert(absf(player.visual.rotation.y) < 0.05)
	assert(player.visual.scale.x < -0.9)
	# One accepted pose drives both lanes, so the procedural driver keeps the same
	# articulation; the mirror is presentation only.
	assert(player.right_knee.rotation.x < player.left_knee.rotation.x - 1.0)
	assert(player.right_leg.rotation.x > 0.7) # Raised thigh makes the knee visible.
	# The authored slide stays on the lane floor and leads feet-first down the course.
	# Measure mid-slide (the clip is already a few frames in) and from the centre
	# lane, so neither the tail of the clip nor lane sway can skew the reading.
	player.lane = 1
	player.position.x = 0.0
	for i in 6:
		await get_tree().physics_frame
	var left_slide_issues: Array = player.slide_contract_issues()
	assert(left_slide_issues.is_empty(), "Left slide contract: %s" % ", ".join(left_slide_issues))
	var left_pose := {
		"yaw": player.visual.rotation.y,
		"left_thigh": player.left_leg.rotation.x, "right_thigh": player.right_leg.rotation.x,
		"left_knee": player.left_knee.rotation.x, "right_knee": player.right_knee.rotation.x,
		"left_arm": player.left_arm.rotation.x, "right_arm": player.right_arm.rotation.x,
		"left_elbow": player.left_elbow.rotation.x, "right_elbow": player.right_elbow.rotation.x,
		"left_hip_roll": player.left_leg.rotation.z, "right_hip_roll": player.right_leg.rotation.z,
	}
	var head_screen := camera.unproject_position(player.head_world_position())
	var viewport_size := get_viewport().get_visible_rect().size
	assert(head_screen.x > 0.0 and head_screen.x < viewport_size.x)
	assert(head_screen.y > 0.0 and head_screen.y < viewport_size.y)
	# Left -> centre retains the mirrored pose instead of snapping back.
	player.lane = 1
	player.position = Vector3(0, 0, PLAYER_Z)
	player.slide_time = 0.0
	player.slide()
	for i in 12:
		await get_tree().physics_frame
	assert(player.slide_direction == -1)
	assert(absf(player.visual.rotation.y) < 0.05)
	assert(player.visual.scale.x < -0.9)
	# Ending that slide must not flip the model on its way back to the
	# run: the centre lane keeps the remembered side (the iOS build used
	# to unwind the mirror to +1 here, crossing zero scale mid-run).
	player.slide_time = 0.0
	for i in 90:
		await get_tree().physics_frame
	assert(player.visual.scale.x < -0.9)
	# Right slide mirrors every articulated limb; its slide turn is baked into the authored clip.
	player.lane = 2
	player.position = Vector3(2.8, 0, PLAYER_Z)
	player.slide_time = 0.0
	player.slide()
	for i in 12:
		await get_tree().physics_frame
	assert(player.slide_direction == 1)
	assert(player.animation_name == "SlideRight")
	assert(absf(player.visual.rotation.y) < 0.05)
	assert(player.visual.scale.x > 0.9)
	assert(player.right_knee.rotation.x < player.left_knee.rotation.x - 1.0)
	assert(player.right_leg.rotation.x > 0.7)
	# The right clip must stay grounded and feet-forward as well.
	player.lane = 1
	player.position.x = 0.0
	for i in 6:
		await get_tree().physics_frame
	var right_slide_issues: Array = player.slide_contract_issues()
	assert(right_slide_issues.is_empty(), "Right slide contract: %s" % ", ".join(right_slide_issues))
	# Both lanes are now the same authored clip: the left lane is that pose mirrored
	# through the model scale, so its limbs read as the mirror image of the right's.
	assert(absf(player.visual.rotation.y - float(left_pose.yaw)) < 0.05)
	assert(absf(player.right_leg.rotation.x - float(left_pose.right_thigh)) < 0.03)
	assert(absf(player.left_leg.rotation.x - float(left_pose.left_thigh)) < 0.03)
	assert(absf(player.right_knee.rotation.x - float(left_pose.right_knee)) < 0.03)
	assert(absf(player.left_knee.rotation.x - float(left_pose.left_knee)) < 0.03)
	assert(absf(player.right_arm.rotation.x - float(left_pose.right_arm)) < 0.03)
	assert(absf(player.left_arm.rotation.x - float(left_pose.left_arm)) < 0.03)
	assert(absf(player.right_elbow.rotation.x - float(left_pose.right_elbow)) < 0.03)
	assert(absf(player.left_elbow.rotation.x - float(left_pose.left_elbow)) < 0.03)
	# Right -> centre retains the mirrored pose instead of resetting left.
	player.lane = 1
	player.position = Vector3(0, 0, PLAYER_Z)
	player.slide_time = 0.0
	player.slide()
	for i in 12:
		await get_tree().physics_frame
	assert(player.slide_direction == 1)
	assert(absf(player.visual.rotation.y) < 0.05)
	assert(player.visual.scale.x > 0.9)
	assert(player.right_knee.rotation.x < player.left_knee.rotation.x - 1.0)
	# Symmetric hold on the right side after the slide ends.
	player.slide_time = 0.0
	for i in 90:
		await get_tree().physics_frame
	assert(player.visual.scale.x > 0.9)
	# Balanced neon bloom reaches glyphs without obscuring halos or signs.
	# The Compatibility renderer silently drops glow and filmic
	# tonemapping, so the project must stay on the Mobile renderer.
	assert(ProjectSettings.get_setting("rendering/renderer/rendering_method") == "mobile")
	assert(ProjectSettings.get_setting("rendering/renderer/rendering_method.mobile") == "mobile")
	# The native Metal RenderingDevice driver leaves some A-series
	# chips stuck on the boot splash with the Mobile renderer
	# (godot #99682/#124881); iOS must go through MoltenVK Vulkan.
	assert(ProjectSettings.get_setting("rendering/rendering_device/driver.ios") == "vulkan")
	assert(world.atmosphere.glow_enabled)
	assert(is_equal_approx(world.atmosphere.glow_intensity, 0.77))
	assert(is_equal_approx(world.atmosphere.glow_hdr_threshold, 0.3))
	# The web bloom composites additively; Godot's default Screen blend
	# reads far weaker, which is why the neon barely glowed on device.
	assert(world.atmosphere.glow_blend_mode == Environment.GLOW_BLEND_MODE_ADDITIVE)
	assert(is_equal_approx(world.atmosphere.glow_strength, 1.12))
	assert(is_equal_approx(world.atmosphere.glow_bloom, 0.08))
	assert(is_equal_approx(world.atmosphere.tonemap_exposure, 0.95))
	assert(is_equal_approx(float(world.atmosphere.get("glow_levels/4")), 1.0))
	# Near-camera bloom fade: distant geometry keeps full emission,
	# geometry at the camera plane drops to the floor.
	assert(is_equal_approx(world.near_glow_scale(-40.0), 1.0))
	assert(is_equal_approx(world.near_glow_scale(12.5), 0.3))
	world.advance(0.0, 0.0)
	var nearest_chunk := 0
	var farthest_chunk := 0
	for i in world.chunks.size():
		if world.chunks[i].position.z > world.chunks[nearest_chunk].position.z:
			nearest_chunk = i
		if world.chunks[i].position.z < world.chunks[farthest_chunk].position.z:
			farthest_chunk = i
	var near_chunk_edge := world.chunk_materials[nearest_chunk]["edge"] as StandardMaterial3D
	var far_chunk_edge := world.chunk_materials[farthest_chunk]["edge"] as StandardMaterial3D
	assert(near_chunk_edge.emission_energy_multiplier < 1.0, "Chunk at the camera has faded neon")
	assert(is_equal_approx(far_chunk_edge.emission_energy_multiplier, 2.8), "Distant chunk keeps full neon")
	var near_chunk_z: float = world.chunks[nearest_chunk].position.z
	world.chunks[nearest_chunk].position.z -= 100.0
	world.advance(0.0, 0.0)
	assert(is_equal_approx(near_chunk_edge.emission_energy_multiplier, 2.8), "Recycled chunks restore full emission")
	world.chunks[nearest_chunk].position.z = near_chunk_z
	world.advance(0.0, 0.0)
	assert(near_chunk_edge.emission_energy_multiplier < 1.0, "Restored chunks can fade again")
	assert(is_equal_approx(player.ring.material_override.albedo_color.a, 0.75))
	assert(is_equal_approx(player.powerup_ring_mat.albedo_color.a, 0.75))
	# The foot trail kicks up from ground level in small particles.
	assert(player.trail.position.y < 0.2, "Trail particles originate at the feet")
	var trail_quad := player.trail.draw_pass_1 as QuadMesh
	assert(trail_quad.size.x <= 0.08, "Trail particles are small")
	assert((player.trail.process_material as ParticleProcessMaterial).scale_max < 0.051, "Trail particle scale stays small")
	var trail_material := trail_quad.material as StandardMaterial3D
	assert(trail_material.albedo_texture != null and trail_material.emission_texture != null, "Trail particles are glyph motes, not squares")
	var glowing_rain: StandardMaterial3D = world.rain_maps[0].material
	assert(glowing_rain.emission_enabled and glowing_rain.emission_texture != null)
	assert(is_equal_approx(glowing_rain.emission_energy_multiplier, 2.2))
	var glowing_barrier := _spawn_entity(EntityScript.Kind.BARRIER, 0, -30.0)
	assert(is_equal_approx(glowing_barrier.danger_mat.emission_energy_multiplier, 1.8))
	assert(glowing_barrier.danger_mat.emission == Color("b48cff"))
	assert(glowing_barrier.visual.get_children().any(func(child): return child is Label3D and child.modulate.r > 1.0))
	# Once past the player the same barrier must stop blooming into
	# the camera (full glow is kept throughout the approach).
	glowing_barrier.advance(40.0, 0.016)
	assert(glowing_barrier.danger_mat.emission_energy_multiplier < 1.1 and glowing_barrier.danger_mat.emission_energy_multiplier > 0.3, "Passed obstacles fade near the camera")
	glowing_barrier.configure(EntityScript.Kind.BARRIER, 0, -30.0)
	glowing_barrier.advance(0.0, 0.016)
	assert(is_equal_approx(glowing_barrier.danger_mat.emission_energy_multiplier, 1.8), "Reused entities restore full emission")
	# A long runway must not pop away while the player is still on
	# it: despawn waits for the trailing edge to pass the camera,
	# and its flanks carry lit trim rather than bare black.
	var long_runway := _spawn_entity(EntityScript.Kind.RUNWAY, 0, 20.0, 2.2, 30.0)
	long_runway.advance(0.0, 0.016)
	assert(long_runway.active, "Long platform stays until its trailing edge passes the camera")
	assert(long_runway.visual.get_children().any(func(child): return child is MeshInstance3D and absf(child.position.x) > 1.1 and child.mesh is BoxMesh and (child.mesh as BoxMesh).size.z > 20.0), "Runway sides carry long lit trim")
	long_runway.advance(30.0, 0.016)
	assert(not long_runway.active, "Long platform despawns once fully behind the camera")
	_clear_entities()
	# A same-lane shard must be collected exactly once.
	player.lane = 1
	player.position = Vector3(0, 0, PLAYER_Z)
	var old_shards := shards
	var readable_shard := _spawn_entity(EntityScript.Kind.SHARD, 1, PLAYER_Z)
	assert(readable_shard.shard_mat.emission_energy_multiplier >= 0.55)
	assert(readable_shard.shard_mat.emission_energy_multiplier <= 0.65)
	assert(readable_shard.shard_ring_mat.emission_energy_multiplier >= 1.9)
	assert(readable_shard.shard_ring_mat.emission_energy_multiplier <= 2.1)
	assert(is_equal_approx(readable_shard.shard_ring_mat.albedo_color.a, 0.75))
	assert(minf(readable_shard.shard_ring_mat.albedo_color.r, minf(readable_shard.shard_ring_mat.albedo_color.g, readable_shard.shard_ring_mat.albedo_color.b)) > 0.8)
	await get_tree().physics_frame
	await get_tree().physics_frame
	assert(shards == old_shards + 1)
	# The configured peak of a barrier arc is collectible at jump height.
	_clear_entities()
	player.position = Vector3(0, 2.05, PLAYER_Z)
	player.vertical_velocity = 0.0
	old_shards = shards
	_spawn_entity(EntityScript.Kind.SHARD, 1, PLAYER_Z, PLAYER_COLLECTION_HEIGHT + PlayerScript.jump_height_at(PlayerScript.JUMP_APEX_TIME))
	await get_tree().physics_frame
	await get_tree().physics_frame
	assert(shards == old_shards + 1)

	# A connected hill rises and descends without losing grounding or causing a hit.
	start_run()
	_clear_entities()
	next_row_at = 100000.0
	player.position = Vector3(0, 0, PLAYER_Z)
	player.lane = 1
	_spawn_hill(1, PLAYER_Z - 12.25, 1.1, false)
	var hill_peak := 0.0
	var hill_grounded := true
	for i in 90:
		await get_tree().physics_frame
		hill_peak = maxf(hill_peak, player.position.y)
		hill_grounded = hill_grounded and player.grounded
	assert(state == State.RUNNING)
	assert(hill_grounded and is_equal_approx(hill_peak, 1.1))
	assert(player.grounded and absf(player.position.y) < 0.001)
	assert(stumble_time == 0.0 and not player.shatter_active)

	# The same hill remains stable at maximum boosted speed.
	start_run()
	_clear_entities()
	next_row_at = 100000.0
	distance = 10000.0
	boost_time = BOOST_DURATION
	player.position = Vector3(0, 0, PLAYER_Z)
	player.lane = 1
	_spawn_hill(1, PLAYER_Z - 12.25, 1.1, false)
	hill_peak = 0.0
	hill_grounded = true
	for i in 45:
		await get_tree().physics_frame
		hill_peak = maxf(hill_peak, player.position.y)
		hill_grounded = hill_grounded and player.grounded
	assert(state == State.RUNNING)
	assert(hill_grounded and hill_peak >= 1.09)
	assert(player.grounded and absf(player.position.y) < 0.001)

	# Two terraces support a real crest jump and an ordinary landing on base track.
	start_run()
	_clear_entities()
	next_row_at = 100000.0
	player.position = Vector3(0, 0, PLAYER_Z)
	player.lane = 1
	_spawn_terrace(1, PLAYER_Z - 16.75, false)
	var terrace_jumped := false
	hill_peak = 0.0
	for i in 150:
		await get_tree().physics_frame
		hill_peak = maxf(hill_peak, player.position.y)
		if not terrace_jumped and player.grounded and is_equal_approx(player.position.y, 1.4):
			_jump()
			terrace_jumped = true
			assert(not player.grounded and player.vertical_velocity > 0.0)
	assert(terrace_jumped and hill_peak > 1.55)
	assert(state == State.RUNNING)
	assert(player.grounded and absf(player.position.y) < 0.001)
	assert(stumble_time == 0.0 and not player.shatter_active)

	# A low lane change into a raised side causes ordinary damage, not a free pass.
	start_run()
	_clear_entities()
	next_row_at = 100000.0
	player.position = Vector3(-2.8, 0, PLAYER_Z)
	player.lane = 0
	player.invulnerable = false
	_spawn_platform(1, PLAYER_Z, PLATFORM_HEIGHT, PLATFORM_LENGTH, false)
	_move_lane(1)
	assert(player.lane == 1 and state == State.RUNNING)
	assert(stumble_time > 0.0 and not player.shatter_active)
	player.position = Vector3(2.8, 0, PLAYER_Z)
	player.lane = 2
	_move_lane(-1)
	assert(state == State.DYING and player.shatter_active, "A second platform-side lane impact is fatal")

	# Equal-height movement between neighbouring raised sections remains safe.
	start_run()
	_clear_entities()
	next_row_at = 100000.0
	player.position = Vector3(-2.8, PLATFORM_HEIGHT, PLAYER_Z)
	player.lane = 0
	player.invulnerable = false
	_spawn_platform(0, PLAYER_Z, PLATFORM_HEIGHT, PLATFORM_LENGTH, false)
	_spawn_platform(1, PLAYER_Z, PLATFORM_HEIGHT, PLATFORM_LENGTH, false)
	_move_lane(1)
	await get_tree().physics_frame
	await get_tree().physics_frame
	assert(state == State.RUNNING and stumble_time == 0.0 and not player.shatter_active)
	assert(player.grounded and is_equal_approx(player.position.y, PLATFORM_HEIGHT))

	# Outward input at either edge is ordinary connection damage, including during Boost.
	for fixture in [[0, -1, -2.8], [2, 1, 2.8]]:
		start_run()
		_clear_entities()
		next_row_at = 100000.0
		player.lane = fixture[0]
		player.position = Vector3(fixture[2], 0, PLAYER_Z)
		player.invulnerable = false
		boost_time = BOOST_DURATION
		_move_lane(fixture[1])
		assert(state == State.RUNNING and stumble_time > 9.0, "The first causeway-edge attempt causes instability")
		assert(boost_time > 5.0, "The edge fixture really had Boost active")
		assert(player.lane == fixture[0] and is_equal_approx(player.position.x, fixture[2]), "Edge damage preserves lane and position")
		assert(not player.shatter_active)
		_move_lane(fixture[1])
		assert(state == State.DYING and player.shatter_active, "A second edge attempt is fatal even during Boost")
		assert(player.lane == fixture[0] and is_equal_approx(player.position.x, fixture[2]))

	# Valid choices rotate exactly 90 degrees; only the chase camera eases afterward.
	for fixture in [["left", -1, PI * 0.5, Vector3.LEFT], ["right", 1, -PI * 0.5, Vector3.RIGHT], ["both", 1, -PI * 0.5, Vector3.RIGHT]]:
		start_run()
		_clear_entities()
		next_row_at = 100000.0
		var initial_lane: int = 2 if fixture[1] < 0 else 0
		player.position = Vector3((initial_lane - 1) * 2.8, 0, PLAYER_Z)
		player.lane = initial_lane
		player.invulnerable = false
		var junction := _spawn_turn(fixture[0], PLAYER_Z - 12.0)
		# Rows beyond the closure must not rotate onto the new straightaway.
		var seeded_entities: Array[Node3D] = []
		seeded_entities.append(_spawn_entity(EntityScript.Kind.WALL, 1, junction.position.z - 12.0))
		seeded_entities.append(_spawn_entity(EntityScript.Kind.BARRIER, 0, junction.position.z - 26.0))
		seeded_entities.append(_spawn_entity(EntityScript.Kind.SHARD, 2, junction.position.z - 36.0))
		seeded_entities.append(_spawn_entity(EntityScript.Kind.MAGNET, 1, junction.position.z - 46.0))
		_spawn_ramp(1, junction.position.z - 56.0, 0.0, 0.85, 6.0)
		seeded_entities.append(entities.back())
		_move_lane(fixture[1])
		assert(junction.selected_turn == fixture[1] and player.lane == initial_lane)
		assert(junction.branch_length >= 60.0 and junction.forward_blocked)
		_update_junction_visibility()
		assert(world.forward_track_chunk_count() == 0)
		var previous_course_heading := course_heading
		var previous_camera_heading := camera_heading
		var largest_course_step := 0.0
		var largest_camera_step := 0.0
		var saw_camera_transition := false
		var saw_world_fixed_branch := false
		var saw_barrier_retracted := false
		var transition_min := -1
		var transition_max := 0
		var settled_exit_count := -1
		var decision_recorded := false
		var decision_error := 0.0
		var decision_barrier_gap := 0.0
		var decision_lane := -1
		var decision_x := 0.0
		var turn_start_distance := -1.0
		var turn_forward_travel := 0.0
		var turn_peak_speed := 0.0
		var previous_distance := distance
		var no_distance_rewind := true
		for i in 130:
			await get_tree().physics_frame
			no_distance_rewind = no_distance_rewind and distance >= previous_distance - 0.0001
			previous_distance = distance
			if not active_turn.is_empty():
				if turn_start_distance < 0.0:
					turn_start_distance = distance
				turn_forward_travel = distance - turn_start_distance
				turn_peak_speed = maxf(turn_peak_speed, speed)
			if not decision_recorded and turn_count == 1:
				decision_recorded = true
				decision_error = junction.position.z + TURN_CENTER_OFFSET - PLAYER_Z
				decision_barrier_gap = PLAYER_Z - (junction.position.z - TURN_BARRIER_OFFSET)
				decision_lane = player.lane
				decision_x = player.position.x
			largest_course_step = maxf(largest_course_step, absf(course_heading - previous_course_heading))
			largest_camera_step = maxf(largest_camera_step, absf(camera_heading - previous_camera_heading))
			previous_course_heading = course_heading
			previous_camera_heading = camera_heading
			if not active_turn.is_empty():
				var active_entity: Node3D = active_turn.entity
				saw_world_fixed_branch = saw_world_fixed_branch or active_entity.get_parent() == self
				saw_barrier_retracted = saw_barrier_retracted or not active_entity.turn_barrier.visible
				saw_camera_transition = saw_camera_transition or (active_turn.progress > 0.05 and active_turn.progress < 0.95)
				var transition_count := 0
				for entity in entities:
					if entity.kind == EntityScript.Kind.TURN:
						continue
					transition_count += 1
					if entity.kind == EntityScript.Kind.BARRIER or entity.kind == EntityScript.Kind.BEAM or entity.kind == EntityScript.Kind.WALL:
						assert(PLAYER_Z - entity.position.z >= POST_TURN_REVEAL_MIN_HAZARD_DISTANCE - 0.75, "The moving reveal preserves the derived worst-case hazard buffer")
				transition_min = transition_count if transition_min < 0 else mini(transition_min, transition_count)
				transition_max = maxi(transition_max, transition_count)
			if turn_count == 1 and active_turn.is_empty() and settled_exit_count < 0:
				settled_exit_count = entities.filter(func(entity): return entity.kind != EntityScript.Kind.TURN).size()
		assert(saw_world_fixed_branch and saw_camera_transition and saw_barrier_retracted)
		assert(no_distance_rewind, "Native course distance never rewinds around a turn")
		assert(turn_forward_travel > 0.5, "The native course advances throughout camera steering")
		assert(turn_forward_travel <= turn_peak_speed * CAMERA_TURN_DURATION * TURN_TRAVEL_SCALE + 0.05, "Native steering uses reduced-speed forward travel without settling-frame overshoot")
		assert(transition_min >= 41 and transition_min == transition_max, "The dense exit is prebuilt with no pop-in during the camera reveal")
		assert(settled_exit_count == transition_max, "Settling reveals the same prebuilt exit without adding entities")
		assert(largest_course_step > 1.5, "The course rotates exactly 90 degrees at once")
		assert(largest_camera_step < 0.2, "Only the camera eases through smaller angles")
		assert(state == State.RUNNING and stumble_time == 0.0)
		assert(turn_count == 1 and last_turn_direction == fixture[1])
		assert(decision_recorded and decision_error >= -0.001 and decision_error < 0.35,
			"A preselected turn commits at the centre strip")
		assert(decision_barrier_gap > 8.0, "The turn happens well before the physical barrier")
		assert(decision_lane == 1 and absf(decision_x) < 0.001)
		assert(player.lane == 1 and absf(player.position.x) < 0.001,
			"Turning from an outer lane recentres the runner")
		assert(is_equal_approx(course_heading, fixture[2]))
		assert(absf(camera_heading - course_heading) < 0.1)
		var forward: Vector3 = course_root.global_transform.basis * Vector3.FORWARD
		assert(forward.dot(fixture[3]) > 0.999)
		assert(player.grounded and absf(player.position.y) < 0.001)
		for seeded in seeded_entities:
			assert(not is_instance_valid(seeded), "No pre-spawned gameplay element survives the turn")
		assert(not entities.is_empty(), "Populated exit content remains present after steering")
		assert(entities.any(func(entity): return entity.kind == EntityScript.Kind.SHARD or entity.kind == EntityScript.Kind.RAMP or entity.kind == EntityScript.Kind.PLATFORM))
		if fixture[0] == "left":
			_clear_entities() # Isolate a directed exit row and its ordinary successor.
			_spawn_pattern(4, true, false)
			assert(entities.size() >= 41, "The directed exit is densely populated before steering")
			assert(entities.filter(func(entity): return entity.kind == EntityScript.Kind.RAMP).size() == 6)
			assert(entities.filter(func(entity): return entity.kind == EntityScript.Kind.PLATFORM).size() == 3)
			var nearest_safe := INF
			var nearby_shards := 0
			var first_hazard: Node3D = null
			for entity in entities:
				if entity.kind == EntityScript.Kind.SHARD and entity.position.z > -45.0:
					nearby_shards += 1
					assert(entity.lane == 1, "Recovery shards form a centre-lane trail")
					nearest_safe = minf(nearest_safe, PLAYER_Z - entity.position.z)
				if first_hazard == null and (entity.kind == EntityScript.Kind.BARRIER or entity.kind == EntityScript.Kind.BEAM or entity.kind == EntityScript.Kind.WALL):
					first_hazard = entity
			assert(nearby_shards >= POST_TURN_RECOVERY_SHARDS, "The exit adds nearby elements")
			assert(is_equal_approx(nearest_safe, 12.0), "Harmless foreground content begins 12 metres away")
			assert(first_hazard != null, "Normal obstacles are not postponed until after recovery")
			assert(is_equal_approx(PLAYER_Z - first_hazard.position.z, POST_TURN_HAZARD_DISTANCE), "Exit hazards spawn exactly 75 metres away")
			_spawn_pattern(4)
			assert(entities.any(func(entity): return (entity.kind == EntityScript.Kind.BARRIER or entity.kind == EntityScript.Kind.BEAM or entity.kind == EntityScript.Kind.WALL) and is_equal_approx(entity.position.z, SPAWN_Z)), "Later rows retain their normal spawn distance")

	# An overdue director still builds one complete exit before steering. The
	# camera reveals those same entities without a second spawn at settling.
	start_run()
	_clear_entities()
	next_row_at = 0.0
	player.position = Vector3(0, 0, PLAYER_Z)
	player.lane = 1
	player.invulnerable = false
	var pending_junction := _spawn_turn("both", PLAYER_Z - 32.0)
	var queued_turn := false
	var approach_forward_rows := 0
	var transition_rows := 0
	var released_rows := 0
	var released_reaction := INF
	var released_damaging := 0
	var released_safe_content := false
	var forced_turn_start := -1.0
	var forced_turn_travel := 0.0
	for i in 240:
		await get_tree().physics_frame
		if not queued_turn and is_instance_valid(pending_junction) and pending_junction.position.z >= -10.5:
			_move_lane(1)
			queued_turn = true
		if turn_count == 0 and is_instance_valid(pending_junction) and pending_junction.position.z > -32.0:
			for entity in entities:
				if is_instance_valid(entity) and entity.kind != EntityScript.Kind.TURN and entity.position.z < pending_junction.position.z - TURN_BARRIER_OFFSET:
					approach_forward_rows += 1
		if not active_turn.is_empty():
			if forced_turn_start < 0.0:
				forced_turn_start = distance
			forced_turn_travel = distance - forced_turn_start
			for entity in entities:
				if is_instance_valid(entity) and entity.kind != EntityScript.Kind.TURN:
					transition_rows += 1
		if turn_count == 1 and active_turn.is_empty():
			var current_rows := 0
			for entity in entities:
				if is_instance_valid(entity) and entity.kind != EntityScript.Kind.TURN:
					current_rows += 1
					released_reaction = minf(released_reaction, PLAYER_Z - entity.position.z)
					if (entity.kind == EntityScript.Kind.BARRIER or entity.kind == EntityScript.Kind.BEAM or entity.kind == EntityScript.Kind.WALL) and PLAYER_Z - entity.position.z < POST_TURN_REVEAL_MIN_HAZARD_DISTANCE - 0.75:
						released_damaging += 1
					if entity.kind == EntityScript.Kind.SHARD or entity.kind == EntityScript.Kind.RAMP or entity.kind == EntityScript.Kind.PLATFORM:
						released_safe_content = true
			if current_rows > 0:
				released_rows = current_rows
				break
	assert(queued_turn, "The forced-director fixture really selects the junction")
	assert(approach_forward_rows == 0, "No director row appears beyond an unresolved junction")
	assert(transition_rows > 0, "The complete exit is present during the camera transition")
	assert(state == State.RUNNING and turn_count == 1 and last_turn_direction == 1)
	assert(released_rows > 0, "The prebuilt exit remains present at settling")
	assert(released_damaging == 0, "The first released row cannot hurt the runner immediately")
	assert(released_safe_content, "The first released row contains coins or elevation")
	assert(forced_turn_travel > 0.5, "The forced-director reveal also keeps moving forward")
	assert(absf(released_reaction - (12.0 - forced_turn_travel)) < 0.75, "The prebuilt foreground trail advances by the measured steering travel")

	# Missing and wrong input remain fatal without Boost.
	for fixture in [["missed", "left", 0, false], ["wrong", "left", 1, false]]:
		start_run()
		_clear_entities()
		next_row_at = 100000.0
		player.invulnerable = false
		if fixture[3]:
			boost_time = BOOST_DURATION
		var fatal_junction := _spawn_turn(fixture[1], PLAYER_Z - 8.0)
		if fixture[2] != 0:
			_move_lane(fixture[2])
		var saw_death_mask := false
		for i in 150:
			await get_tree().physics_frame
			if state == State.DYING:
				var expected_limit: float = fatal_junction.position.z - TURN_BARRIER_OFFSET
				assert(world.has_forward_limit and is_equal_approx(world.forward_limit, expected_limit), fixture[0])
				assert(world.forward_track_chunk_count() == 0, fixture[0])
				saw_death_mask = true
			if state == State.GAME_OVER:
				break
		assert(saw_death_mask, fixture[0])
		assert(state == State.GAME_OVER and player.shatter_active, fixture[0])
		assert(turn_count == 0 and last_turn_direction == 0 and is_zero_approx(course_heading), fixture[0])
		assert(active_turn.is_empty() and is_zero_approx(stumble_time), fixture[0])
		assert(world.has_forward_limit and world.forward_track_chunk_count() == 0, fixture[0])

	# Boost selects an open branch automatically; valid input still has priority.
	for fixture in [["right", 0, 1, -PI * 0.5], ["left", 1, -1, PI * 0.5], ["both", 0, 1, -PI * 0.5], ["both", -1, -1, PI * 0.5]]:
		start_run()
		_clear_entities()
		next_row_at = 100000.0
		player.invulnerable = false
		boost_time = BOOST_DURATION
		_spawn_turn(fixture[0], PLAYER_Z - 8.0)
		if fixture[1] != 0:
			_move_lane(fixture[1])
		var saw_boost := false
		var saw_regular_continuation := false
		for i in 150:
			await get_tree().physics_frame
			saw_boost = saw_boost or boost_time > 0.0
			if turn_count == 1 and not saw_regular_continuation:
				saw_regular_continuation = entities.any(func(entity): return entity.position.z <= SPAWN_Z + 1.0)
			if turn_count == 1 and active_turn.is_empty() and not entities.is_empty():
				break
		assert(saw_boost, "Boost was active at the junction")
		assert(state == State.RUNNING and not player.shatter_active)
		assert(turn_count == 1 and last_turn_direction == fixture[2])
		assert(world.area_index == 0 and hud.area_label.text.contains("NEON CAUSEWAY"), "Turns never switch environments")
		assert(entities.size() >= 48, "The exit, connector, and regular continuation are prebuilt together")
		assert(saw_regular_continuation, "The first regular continuation is prebuilt at its normal origin before steering advances it")
		assert(entities.filter(func(entity): return entity.has_meta("post_turn_connector")).size() >= 6, "Shard connectors bridge the exit into the regular mix")
		assert(absf(course_heading - float(fixture[3])) < 0.001)
		var expected_automatic: bool = fixture[0] != "both" or fixture[1] == 0
		assert(last_turn_automatic == expected_automatic)
		assert(player.lane == 1 and absf(player.position.x) < 0.001)
		assert(entities.all(func(entity): return (entity.kind != EntityScript.Kind.BARRIER and entity.kind != EntityScript.Kind.BEAM and entity.kind != EntityScript.Kind.WALL) or PLAYER_Z - entity.position.z >= POST_TURN_REVEAL_MIN_HAZARD_DISTANCE - 0.75))

	# Procedural power-ups alternate less often and use the real native spawn path.
	assert(_powerup_for_row(0) == -1)
	assert(_powerup_for_row(5) == -1)
	assert(_powerup_for_row(10) == EntityScript.Kind.MAGNET)
	assert(_powerup_for_row(20) == EntityScript.Kind.BOOST)
	assert(_powerup_for_row(70) == EntityScript.Kind.MAGNET)
	assert(_powerup_for_row(80) == EntityScript.Kind.BOOST)
	assert(_powerup_for_row(90) == EntityScript.Kind.MAGNET)
	assert(_powerup_for_row(140) == EntityScript.Kind.BOOST)
	assert(_powerup_for_row(150) == EntityScript.Kind.MAGNET)
	assert(_powerup_for_row(160) == EntityScript.Kind.BOOST)
	var saved_rng_state := rng.state
	rng.seed = 0x4d415452
	var first_turn_at := _next_turn_distance(100.0)
	var second_turn_at := _next_turn_distance(first_turn_at)
	assert(first_turn_at >= 740.0 and first_turn_at <= 1060.0)
	assert(second_turn_at - first_turn_at >= TURN_MIN_DISTANCE and second_turn_at - first_turn_at <= TURN_MAX_DISTANCE)
	assert(not is_equal_approx(first_turn_at - 100.0, second_turn_at - first_turn_at))
	rng.state = saved_rng_state
	var area_rng_state := rng.state
	start_run()
	_clear_entities()
	next_row_at = 100000.0
	next_turn_at = INF
	next_area_at = 120.0
	_update_area_director()
	assert(not area_transition.is_empty() and float(area_transition.start_at) == 120.0)
	assert(world.transition_gates.size() == 4 and world.area_index == 0 and turn_count == 0)
	var source_edge: Color = world.mat_edge.albedo_color
	distance = 165.0
	_update_area_director()
	assert(area_transition.started and is_equal_approx(float(area_transition.progress), 0.5))
	assert(world.mat_edge.albedo_color != source_edge and world.area_index == 0)
	assert(hud.area_label.text.contains("AREA LINK"))
	world.transition_gates[1].position.z = 0.0
	world.advance(0.0, 0.0)
	assert(not world.transition_gates[1].visible, "Near transition gates dissolve before crossing the camera")
	distance = 210.0
	_update_area_director()
	assert(area_transition.is_empty() and world.transition_gates.is_empty())
	assert(world.area_index == 1 and turn_count == 0, "A straightaway transition changes area without a turn")
	assert(hud.area_label.text.contains("THE ARCHIVE"))
	assert(next_area_at - distance >= AREA_MIN_DISTANCE and next_area_at - distance <= AREA_MAX_DISTANCE)
	rng.state = area_rng_state
	_clear_entities()
	_spawn_pattern(0)
	var filler_count := 0
	for entity in entities:
		if entity.kind == EntityScript.Kind.SHARD and entity.position.z >= SPAWN_Z + 5.0 and entity.position.z <= SPAWN_Z + 12.1:
			filler_count += 1
	assert(filler_count == 4, "Sparse ordinary rows receive four safe approach shards")
	_clear_entities()
	assert(_resolve_turn("both", 0).valid == false)
	assert(_resolve_turn("left", 1, true).valid and _resolve_turn("left", 1, true).direction == -1)
	assert(_resolve_turn("right", 0, true).automatic and _resolve_turn("right", 0, true).direction == 1)
	assert(_resolve_turn("both", 0, true).direction == 1)
	assert(not _resolve_turn("both", -1, true).automatic and _resolve_turn("both", -1, true).direction == -1)
	_clear_entities()
	row_index = 10
	_spawn_pattern(6)
	var magnet_count := 0
	for entity in entities:
		if entity.kind == EntityScript.Kind.MAGNET:
			magnet_count += 1
	assert(magnet_count == 1)
	_clear_entities()
	row_index = 20
	_spawn_pattern(6)
	var boost_count := 0
	for entity in entities:
		if entity.kind == EntityScript.Kind.BOOST:
			boost_count += 1
	assert(boost_count == 1)

	# A real Magnet pickup refreshes and pulls an unreachable cross-lane shard.
	start_run()
	_clear_entities()
	next_row_at = 100000.0
	player.position = Vector3(0, 0, PLAYER_Z)
	player.lane = 1
	_spawn_entity(EntityScript.Kind.MAGNET, 1, PLAYER_Z)
	await get_tree().physics_frame
	await get_tree().physics_frame
	assert(magnet_time > 7.5 and magnet_time <= MAGNET_DURATION)
	assert(hud.magnet_label.visible)
	magnet_time = 0.3
	_spawn_entity(EntityScript.Kind.MAGNET, 1, PLAYER_Z)
	await get_tree().physics_frame
	await get_tree().physics_frame
	assert(magnet_time > 7.5, "Repeat Magnet refreshes rather than stacking")
	_clear_entities()
	player.lane = 2
	player.position = Vector3(2.8, 0, PLAYER_Z)
	old_shards = shards
	var attracted_shard := _spawn_entity(EntityScript.Kind.SHARD, 0, PLAYER_Z - 11.0, 3.15)
	for i in 3:
		await get_tree().physics_frame
	assert(attracted_shard.position.x > -2.8 and attracted_shard.position.y < 3.15)
	# The shard has to close on the body itself. Pulling X only would park it in a
	# column ahead of the runner and carry it along without ever reaching him.
	var chest_offset := absf(attracted_shard.position.x - player.magnet_target().x)
	var initial_offset := chest_offset
	for i in 55:
		await get_tree().physics_frame
		if not is_instance_valid(attracted_shard) or not attracted_shard.active:
			break
		chest_offset = minf(chest_offset, absf(attracted_shard.position.x - player.magnet_target().x))
	# The shard is collected as soon as it is inside MAGNET_COLLECT_RADIUS, so the
	# last frame it is still observable sits a pull step short of the body; the
	# closer it converges, the more clearly it is homing on the body rather than
	# lining up in a lane column.
	assert(chest_offset < 1.2 and chest_offset < initial_offset * 0.5,
		"Magnet homes the shard on the runner's body, got %.2f from %.2f" % [chest_offset, initial_offset])
	assert(shards == old_shards + 1, "Magnet collects an elevated shard two lanes away")

	# A junction rotates the course root by 90 degrees, while the chest is a global
	# bone position and shards live in course space. Mixing the two sent shards to
	# the lane centre and grew with a shard's height, so assert on a turned course
	# with elevated shards.
	var turned := _force_course_turn(-1)
	assert(absf(absf(turned) - PI * 0.5) < 0.01, "The course turns 90 degrees, got %.2f" % turned)
	for lane in [0, 2]:
		_clear_entities()
		player.lane = lane
		player.position = Vector3(float(lane - 1) * 2.8, 0, PLAYER_Z)
		magnet_time = MAGNET_DURATION
		var turned_shard := _spawn_entity(EntityScript.Kind.SHARD, 1, PLAYER_Z - 11.0, 3.2)
		var high_shard := _spawn_entity(EntityScript.Kind.SHARD, 1, PLAYER_Z - 11.5, 6.0)
		var closest_lane := 99.0
		for i in 60:
			await get_tree().physics_frame
			if not is_instance_valid(turned_shard) or not turned_shard.active:
				break
			closest_lane = minf(closest_lane, absf(turned_shard.position.x - player.position.x))
		if is_instance_valid(high_shard) and high_shard.active:
			closest_lane = minf(closest_lane, absf(high_shard.position.x - player.position.x))
		assert(closest_lane < 1.2,
			"On a turned course the magnet homes on the body in lane %d, got %.2f" % [lane, closest_lane])

	# The pull has to work from every lane, not only from a centred runner: a
	# shard in another lane must still converge on the body when the runner is in
	# an outer lane, which is where a lane-column pull used to look wrong.
	for lane in [0, 2]:
		_clear_entities()
		player.lane = lane
		player.position = Vector3(float(lane - 1) * 2.8, 0, PLAYER_Z)
		old_shards = shards
		var lane_shard := _spawn_entity(EntityScript.Kind.SHARD, 1, PLAYER_Z - 9.0, 1.2)
		var lane_closest := 99.0
		for i in 45:
			await get_tree().physics_frame
			if not is_instance_valid(lane_shard) or not lane_shard.active:
				break
			lane_closest = minf(lane_closest, absf(lane_shard.position.x - player.magnet_target().x))
		assert(lane_closest < 1.2, "Magnet homes on the body from lane %d, got %.2f" % [lane, lane_closest])
		assert(shards == old_shards + 1, "Magnet collects a cross-lane shard from lane %d" % lane)

	# Boost coexists with Magnet, freezes on pause, and smashes every hazard.
	_clear_entities()
	player.lane = 1
	player.position = Vector3(0, 0, PLAYER_Z)
	_spawn_entity(EntityScript.Kind.BOOST, 1, PLAYER_Z)
	await get_tree().physics_frame
	await get_tree().physics_frame
	assert(boost_time > 5.5 and magnet_time > 0.0)
	assert(player.powerup_ring.visible)
	assert(speed > minf(MAX_SPEED, BASE_SPEED + distance * 0.0075) * 1.3)
	pause_run()
	var paused_magnet := magnet_time
	var paused_boost := boost_time
	for i in 10:
		await get_tree().physics_frame
	assert(is_equal_approx(magnet_time, paused_magnet))
	assert(is_equal_approx(boost_time, paused_boost))
	resume_run()
	_clear_entities()
	stumble_time = 5.0
	player.position = Vector3(0, 0, PLAYER_Z)
	player.vertical_velocity = 0.0
	player.slide_time = 0.0
	player.invulnerable = false
	_spawn_entity(EntityScript.Kind.BARRIER, 1, PLAYER_Z)
	_spawn_entity(EntityScript.Kind.BEAM, 1, PLAYER_Z)
	_spawn_entity(EntityScript.Kind.WALL, 1, PLAYER_Z)
	await get_tree().physics_frame
	await get_tree().physics_frame
	assert(state == State.RUNNING)
	assert(smashed_obstacles == 3)
	assert(stumble_time > 0.0 and boost_time > 0.0, "Boost prevents a fatal second unstable hit")
	assert(hud.boost_label.visible)
	stumble_time = 0.0
	magnet_time = 0.04
	boost_time = 0.04
	for i in 8:
		await get_tree().physics_frame
	assert(magnet_time == 0.0 and boost_time == 0.0)
	assert(not player.powerup_ring.visible)
	assert(not hud.magnet_label.visible and not hud.boost_label.visible)
	assert(absf(speed - minf(MAX_SPEED, BASE_SPEED + distance * 0.0075)) < 0.1)
	start_run()
	assert(magnet_time == 0.0 and boost_time == 0.0 and smashed_obstacles == 0)

	# The first firewall hit destabilizes the connection; overlapping frames cannot retrigger it.
	_clear_entities()
	player.position = Vector3(0, 0, PLAYER_Z)
	player.vertical_velocity = 0.0
	player.slide_time = 0.0
	_spawn_entity(EntityScript.Kind.WALL, 1, PLAYER_Z)
	await get_tree().physics_frame
	await get_tree().physics_frame
	assert(state == State.RUNNING)
	assert(stumble_time > 9.0)
	assert("CONNECTION UNSTABLE" in hud.status_label.text)
	assert(hud.flash.color.a > 0.0)
	assert(player.visible_recovery_glyph_count() >= 6)
	assert(player.recovery_glyphs.size() == 10)
	for glyph_data in player.recovery_glyphs:
		assert(glyph_data.node is Sprite3D)
		assert(glyph_data.node.texture.get_width() == 128)
	if not reduced_motion:
		assert(shake_time > 0.0)
	for i in 4:
		await get_tree().physics_frame
	assert(state == State.RUNNING)
	pause_run()
	var paused_stumble := stumble_time
	for i in 10:
		await get_tree().physics_frame
	assert(is_equal_approx(stumble_time, paused_stumble))
	resume_run()
	# A different obstacle shatters the runner in slow motion before showing results.
	_clear_entities()
	_spawn_entity(EntityScript.Kind.WALL, 1, PLAYER_Z)
	await get_tree().physics_frame
	await get_tree().physics_frame
	assert(state == State.DYING)
	assert(player.shatter_active and player.shatter_pieces.size() == 96)
	assert(not player.visual.visible and player.shatter_root.visible)
	assert(not hud.game_over.visible)
	assert(magnet_time == 0.0 and boost_time == 0.0)
	assert(player.visible_recovery_glyph_count() == 0)
	var frozen_distance := distance
	var first_fragment_position: Vector3 = player.shatter_pieces[0].node.position
	for i in 30:
		await get_tree().physics_frame
	assert(state == State.DYING)
	assert(death_scale <= DEATH_SLOW_SCALE + 0.001)
	assert(is_equal_approx(distance, frozen_distance))
	assert(player.shatter_pieces[0].node.position.distance_to(first_fragment_position) > 0.01)
	assert(not hud.game_over.visible)
	for i in 70:
		await get_tree().physics_frame
	assert(state == State.GAME_OVER)
	assert(hud.game_over.visible)
	start_run()
	assert(score == 0 and shards == 0 and state == State.RUNNING)
	assert(stumble_time == 0.0)
	assert(not player.shatter_active and player.shatter_pieces.is_empty() and player.visual.visible)
	# After recovery, a new hit grants a fresh instability window rather than ending the run.
	_clear_entities()
	player.position = Vector3(0, 0, PLAYER_Z)
	_spawn_entity(EntityScript.Kind.WALL, 1, PLAYER_Z)
	await get_tree().physics_frame
	await get_tree().physics_frame
	assert(state == State.RUNNING and stumble_time > 9.0)
	for i in 50:
		await get_tree().physics_frame
	assert(player.visible_recovery_glyph_count() >= 6)
	assert(hud.flash.color.a >= 0.02) # Recovery pulse outlasts the impact flash.
	stumble_time = 0.08
	for i in 8:
		await get_tree().physics_frame
	assert(stumble_time == 0.0)
	assert("SIGNAL STABLE" in hud.status_label.text)
	for i in 50:
		await get_tree().physics_frame
	assert(shake_time == 0.0)
	assert(player.visible_recovery_glyph_count() == 0)
	assert(hud.instability_remaining == 0.0)
	assert(hud.flash.color.a < 0.02)
	assert(absf(camera.h_offset) < 0.01 and absf(camera.v_offset) < 0.01)
	_clear_entities()
	player.position = Vector3(0, 0, PLAYER_Z)
	_spawn_entity(EntityScript.Kind.WALL, 1, PLAYER_Z)
	await get_tree().physics_frame
	await get_tree().physics_frame
	assert(state == State.RUNNING and stumble_time > 9.0)
	start_run()
	assert(stumble_time == 0.0)
	return_to_menu()
	audio.stop_all()
	await get_tree().process_frame
	await get_tree().process_frame
	print("SMOKE_TEST_PASS: matrix-operative/start/input/stride-jump/mirrored-slide-direction/generation/pause/ballistic-arc/jump-pad-high-arc/high-barrier-runway/short-barrier-top-powerup/ramp-ascent/ramp-descent/boosted-hill/terrace-jump/platform-lane-side-impact/causeway-edge-hits/left-turn/right-turn/choice-turn/reduced-speed-forward-turns/center-strip-safe-exit/missed-barrier-death/wrong-barrier-death/boost-auto-turn/white-halo/beam/shard/directed-powerups/magnet-refresh/cross-lane-attraction/boost-speed/boost-smash/powerup-pause-expiry-cleanup/connection-instability/pulse/glyphs/second-hit/slow-motion-shatter/recovery/restart")
	get_tree().quit(0)
