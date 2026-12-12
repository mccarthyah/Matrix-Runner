extends SceneTree
## Headless UI regression test. Run with --script res://tests/ui_layout_test.gd.

func _initialize() -> void:
	call_deferred("_run")

func _run() -> void:
	var scene = load("res://scenes/main.tscn").instantiate()
	scene.test_mode = true
	root.add_child(scene)
	await process_frame
	await process_frame
	var title_parts: Array[Label] = []
	for child in scene.hud.menu.get_children():
		if child is Label and child.text in ["NEON", "FINITY"]:
			_assert_rect(child.get_global_rect(), root.get_visible_rect(), "menu title " + child.text)
			title_parts.append(child)
	assert(title_parts.size() == 2)
	assert(title_parts[0].text == "NEON" and title_parts[1].text == "FINITY")
	assert(is_equal_approx(title_parts[0].position.y, title_parts[1].position.y), "NEONFINITY is one continuous title line")
	assert(title_parts[0].get_global_rect().end.x <= title_parts[1].position.x + 1.0, "title halves do not overlap")
	_assert_rect(scene.hud.distance_label.get_global_rect(), root.get_visible_rect(), "distance HUD")
	scene.hud.update_stats(0, 0, 0, 24.3, 9.0, 8.0, 6.0)
	assert("CONNECTION UNSTABLE" in scene.hud.status_label.text)
	assert("MAGNET" in scene.hud.magnet_label.text and scene.hud.magnet_label.visible)
	assert("BOOST" in scene.hud.boost_label.text and scene.hud.boost_label.visible)
	_assert_rect(scene.hud.status_label.get_global_rect(), root.get_visible_rect(), "connection instability HUD")
	_assert_rect(scene.hud.magnet_label.get_global_rect(), root.get_visible_rect(), "Magnet HUD")
	_assert_rect(scene.hud.boost_label.get_global_rect(), root.get_visible_rect(), "Boost HUD")
	assert(scene.hud.magnet_bar.visible and is_equal_approx(scene.hud.magnet_bar.value, 8.0), "Magnet progress bar shows the remaining time")
	assert(scene.hud.boost_bar.visible and is_equal_approx(scene.hud.boost_bar.value, 6.0), "Boost progress bar shows the remaining time")
	_assert_rect(scene.hud.magnet_bar.get_global_rect(), root.get_visible_rect(), "Magnet progress bar")
	_assert_rect(scene.hud.boost_bar.get_global_rect(), root.get_visible_rect(), "Boost progress bar")
	scene.hud.show_toast("SECTOR 08 // TEST POPUP", 1.5)
	assert(scene.hud.toast.get_theme_font_size("font_size") >= 28, "Info popups are phone-legible")
	_assert_rect(scene.hud.toast.get_global_rect(), root.get_visible_rect(), "toast popup")
	assert(not scene.hud.toast_panel.get_global_rect().intersects(scene.hud.magnet_bar.get_global_rect()), "Info popups never cover the Magnet progress bar")
	assert(not scene.hud.toast_panel.get_global_rect().intersects(scene.hud.boost_bar.get_global_rect()), "Info popups never cover the Boost progress bar")
	scene.hud.begin_countdown()
	await process_frame
	assert(scene.hud.countdown_label.text == "JACK IN" and scene.hud.countdown_panel.visible, "Game-start announcements show on their backing card")
	assert(scene.hud.countdown_label.get_theme_color("font_color").is_equal_approx(Color("d5eaff")), "Game-start announcements are near-white, not blue-on-blue")
	_assert_rect(scene.hud.countdown_panel.get_global_rect(), root.get_visible_rect(), "countdown backing card")
	scene.hud.show_pause()
	await process_frame
	var pause_box := _dialog_panel(scene.hud.pause_screen)
	_assert_rect(pause_box.get_global_rect(), root.get_visible_rect(), "pause dialog")
	scene.hud.show_results(1200, 120, 0, 1200, false)
	await process_frame
	var results_box := _dialog_panel(scene.hud.game_over)
	_assert_rect(results_box.get_global_rect(), root.get_visible_rect(), "results dialog")
	for child in scene.hud.touch_controls.get_children():
		if child is Button:
			_assert_rect(child.get_global_rect(), root.get_visible_rect(), "touch control " + child.text)
	# Portrait (device rotated / held upright): the sensor layout must
	# engage and every visible screen must still fit the tall window.
	# Portrait mirrors the web edition exactly: shared 52-degree lens, the
	# same chase offset as landscape, full-width menu panel with
	# a clear preview, world annotations hidden. It also proves the
	# detection channel, because _ready() ran before this resize and
	# the layout has to flip without a restart.
	root.size = Vector2i(720, 1280)
	await process_frame
	await process_frame
	assert(scene.portrait_layout, "portrait aspect engages the portrait layout")
	assert(is_equal_approx(scene.camera_base_fov, 52.0), "portrait keeps the shared 52-degree lens")
	assert(is_equal_approx(scene.camera_back_distance, 8.5), "portrait keeps the web chase offset")
	assert(is_equal_approx(scene.menu_camera_distance, 12.5), "portrait keeps the web menu camera")
	scene.hud.show_menu(0)
	await process_frame
	title_parts.clear()
	for child in scene.hud.menu.get_children():
		if child is Label and child.text in ["NEON", "FINITY"]:
			_assert_rect(child.get_global_rect(), root.get_visible_rect(), "portrait menu title " + child.text)
			title_parts.append(child)
	assert(title_parts.size() == 2)
	_assert_rect(scene.hud.menu_start.get_global_rect(), root.get_visible_rect(), "portrait menu start button")
	_assert_rect(scene.hud.menu_shade.get_global_rect(), root.get_visible_rect(), "portrait menu shade")
	var header: Rect2 = scene.hud.menu_header_shade.get_global_rect()
	var controls: Rect2 = scene.hud.menu_shade.get_global_rect()
	assert(scene.hud.menu_header_shade.visible)
	assert(scene.hud.menu_subtitle.get_global_rect().end.y <= header.end.y)
	assert(scene.hud.menu_start.position.y >= controls.position.y)
	assert(scene.camera.unproject_position(Vector3(0, scene.player.RUNNER_HEIGHT, scene.PLAYER_Z)).y > header.end.y)
	assert(scene.camera.unproject_position(Vector3(0, 0, scene.PLAYER_Z)).y < controls.position.y)
	_assert_rect(scene.hud.character_credit.get_global_rect(), root.get_visible_rect(), "portrait credit")
	assert(not scene.hud.menu_sector.visible, "portrait hides the world annotations like the web narrow layout")
	assert(scene.hud.menu_shade.get_global_rect().size.x >= root.get_visible_rect().size.x - 1.0, "portrait menu panel is full width like the web")
	scene.hud.show_game()
	await process_frame
	_assert_rect(scene.hud.distance_label.get_global_rect(), root.get_visible_rect(), "portrait distance HUD")
	for child in scene.hud.touch_controls.get_children():
		if child is Button:
			_assert_rect(child.get_global_rect(), root.get_visible_rect(), "portrait touch control " + child.text)
	# Rotating back must restore the landscape layout just as directly,
	# including the shared web camera framing.
	root.size = Vector2i(1280, 720)
	await process_frame
	await process_frame
	assert(not scene.portrait_layout, "landscape aspect restores the landscape layout")
	assert(is_equal_approx(scene.camera_base_fov, 52.0), "landscape uses the shared camera framing")
	assert(is_equal_approx(scene.camera_back_distance, 8.5), "landscape uses the shared chase distance")
	assert(not scene.hud.menu_header_shade.visible)
	assert(scene.hud.menu_sector.visible, "landscape restores the world annotations")
	scene.queue_free()
	await process_frame
	await process_frame
	print("UI_LAYOUT_TEST_PASS: HUD/magnet/boost/connection-unstable/pause/results/touch controls are inside viewport")
	quit(0)

func _dialog_panel(screen: Control) -> Panel:
	for child in screen.get_children():
		if child is Panel and child.size.x < 700:
			return child
	return null

func _assert_rect(rect: Rect2, viewport: Rect2, label: String) -> void:
	assert(rect.position.x >= viewport.position.x, label + " crosses left edge")
	assert(rect.position.y >= viewport.position.y, label + " crosses top edge")
	assert(rect.end.x <= viewport.end.x + 1.0, label + " crosses right edge")
	assert(rect.end.y <= viewport.end.y + 1.0, label + " crosses bottom edge")
