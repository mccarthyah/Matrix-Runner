extends CanvasLayer
## Resolution-independent terminal UI, including touch controls and menu flow.

const GameConfig = preload("res://scripts/game_config.gd")

signal character_requested(id: String)
signal start_requested
signal restart_requested
signal resume_requested
signal quit_to_menu_requested
signal pause_requested
signal sound_toggled
signal motion_toggled
signal lane_requested(direction: int)
signal jump_requested
signal slide_requested

const BLUE := Color("59baff")
const AMBER := Color("ffd166")
const CYAN := Color("69ddff")
const PALE := Color("d5eaff")
const MUTED := Color("6f95bd")
const DIM := Color("173b68")
const BLACK := Color("020713")

var font: Font
var bold: Font
var regular: Font
var root: Control
var menu: Control
var game_hud: Control
var pause_screen: Control
var game_over: Control
var touch_controls: Control
# Menu elements whose arrangement differs between the landscape and
# portrait layouts (see apply_layout). Everything outside the menu is
# anchor-driven and already follows the window.
var menu_shade: Panel
var menu_header_shade: Panel
var menu_divider: ColorRect
var menu_brand: Label
var menu_version: Label
var menu_eyebrow: Label
var menu_title_neon: Label
var menu_title_finity: Label
var menu_rule: ColorRect
var menu_subtitle: Label
var menu_start: Button
var menu_controls: Label
var menu_node_tag: Label
var menu_sector: Label
var menu_hint: Label
var character_legend: Label
var character_buttons: Dictionary = {}
var character_credit: Button
var license_dialog: AcceptDialog
var license_text: TextEdit
var selected_character := "operative"
var speed_block: Control
var hud_footer: Label
var flash: ColorRect
var toast: Label
var toast_panel: Panel
var toast_time := 0.0
var score_label: Label
var distance_label: Label
var area_label: Label
var shard_label: Label
var magnet_label: Label
var boost_label: Label
var magnet_bar: ProgressBar
var boost_bar: ProgressBar

# Powerup bar ranges, mirroring Main.MAGNET_DURATION / Main.BOOST_DURATION
# in scripts/main.gd (the HUD only ever receives seconds remaining).
const MAGNET_SECONDS := 8.0
const BOOST_SECONDS := 6.0
var speed_label: Label
var status_label: Label
var speed_bar: ProgressBar
var best_menu_label: Label
var final_score_label: Label
var final_distance_label: Label
var final_shards_label: Label
var final_best_label: Label
var new_best_label: Label
var sound_button: Button
var motion_button: Button
var countdown_label: Label
var countdown_panel: Panel
var countdown_time := 0.0
var instability_remaining := 0.0
var instability_pulse_time := 0.0
var reduced_motion := false
var sound_enabled := true

func _ready() -> void:
	font = load("res://assets/fonts/DejaVuSansMono.ttf")
	bold = load("res://assets/fonts/DejaVuSansMono-Bold.ttf")
	regular = load("res://assets/fonts/DejaVuSans.ttf")
	layer = 10
	root = Control.new()
	root.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(root)
	root.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_build_flash()
	_build_menu()
	_build_game_hud()
	_build_pause()
	_build_game_over()
	_build_touch_controls()
	# Info popups (sector transitions, turn and hit warnings) must read
	# at a glance on a phone: large type on a dark backing card, not the
	# 18pt line that used to sit bare over the course. The card sits
	# BELOW the top-left stack (score/shards/magnet/boost end at
	# y≈240): at its old y=146 slot it covered the magnet/boost
	# progress bars whenever a message popped mid-powerup.
	toast_panel = _panel(root, Color(0.008, 0.02, 0.06, 0.85), BLUE)
	_place(toast_panel, Control.PRESET_CENTER_TOP, Vector2(-350, 252), Vector2(700, 64))
	toast_panel.modulate.a = 0.0
	toast = _label(root, "", 30, BLUE, true)
	toast.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	toast.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	_place(toast, Control.PRESET_CENTER_TOP, Vector2(-350, 252), Vector2(700, 64))
	show_menu(0)

func _panel(parent: Control, color: Color, border: Color = Color.TRANSPARENT) -> Panel:
	var panel := Panel.new()
	var style := StyleBoxFlat.new()
	style.bg_color = color
	style.border_color = border
	style.set_border_width_all(1 if border.a > 0 else 0)
	style.corner_radius_top_left = 3
	style.corner_radius_top_right = 3
	style.corner_radius_bottom_left = 3
	style.corner_radius_bottom_right = 3
	panel.add_theme_stylebox_override("panel", style)
	parent.add_child(panel)
	return panel

func _label(parent: Control, text: String, font_size: int, color: Color = PALE, use_bold: bool = false) -> Label:
	var label := Label.new()
	label.text = text
	label.add_theme_font_override("font", bold if use_bold else font)
	label.add_theme_font_size_override("font_size", font_size)
	label.add_theme_color_override("font_color", color)
	label.mouse_filter = Control.MOUSE_FILTER_IGNORE
	parent.add_child(label)
	return label

func _button(parent: Control, text: String, primary: bool = false) -> Button:
	var button := Button.new()
	button.text = text
	button.custom_minimum_size = Vector2(230, 50)
	button.add_theme_font_override("font", bold)
	button.add_theme_font_size_override("font_size", 16)
	button.add_theme_color_override("font_color", BLACK if primary else BLUE)
	button.add_theme_color_override("font_hover_color", BLACK if primary else PALE)
	button.add_theme_color_override("font_pressed_color", BLACK)
	for state in ["normal", "hover", "pressed", "focus"]:
		var style := StyleBoxFlat.new()
		style.bg_color = BLUE if primary else Color("071329")
		if state == "hover":
			style.bg_color = Color("a1d5ff") if primary else Color("12305c")
		if state == "pressed":
			style.bg_color = PALE
		style.border_color = BLUE if state == "focus" else (BLUE if primary else DIM)
		style.set_border_width_all(2 if state == "focus" else 1)
		style.corner_radius_top_left = 3
		style.corner_radius_top_right = 3
		style.corner_radius_bottom_left = 3
		style.corner_radius_bottom_right = 3
		style.content_margin_left = 18
		style.content_margin_right = 18
		button.add_theme_stylebox_override(state, style)
	button.mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND
	parent.add_child(button)
	return button

func _line(parent: Control, pos: Vector2, size: Vector2, color: Color = DIM) -> ColorRect:
	var line := ColorRect.new()
	line.color = color
	line.position = pos
	line.size = size
	line.mouse_filter = Control.MOUSE_FILTER_IGNORE
	parent.add_child(line)
	return line

func _fullscreen() -> Control:
	var control := Control.new()
	control.mouse_filter = Control.MOUSE_FILTER_IGNORE
	root.add_child(control)
	control.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	return control

func _place(control: Control, preset: int, offset: Vector2, dimensions: Vector2) -> void:
	# Position is absolute; offsets are relative to the anchor. Set all four
	# explicitly so centered/right/bottom controls behave at every resolution.
	control.set_anchors_preset(preset)
	control.offset_left = offset.x
	control.offset_top = offset.y
	control.offset_right = offset.x + dimensions.x
	control.offset_bottom = offset.y + dimensions.y

func _power_bar(fill_color: Color) -> ProgressBar:
	var bar := ProgressBar.new()
	bar.show_percentage = false
	bar.value = 0.0
	bar.visible = false
	bar.mouse_filter = Control.MOUSE_FILTER_IGNORE
	var bg := StyleBoxFlat.new()
	bg.bg_color = DIM
	var fill := StyleBoxFlat.new()
	fill.bg_color = fill_color
	bar.add_theme_stylebox_override("background", bg)
	bar.add_theme_stylebox_override("fill", fill)
	return bar

func _build_flash() -> void:
	flash = ColorRect.new()
	flash.color = Color(0.22, 0.58, 1.0, 0.0)
	flash.mouse_filter = Control.MOUSE_FILTER_IGNORE
	root.add_child(flash)
	flash.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	# Restrained scanlines and edge vignette using a screen-space shader.
	var scanlines := ColorRect.new()
	scanlines.mouse_filter = Control.MOUSE_FILTER_IGNORE
	var shader := Shader.new()
	shader.code = "shader_type canvas_item; void fragment(){ float scan = sin(UV.y * 900.0) * 0.018; vec2 p = UV * 2.0 - 1.0; float vignette = smoothstep(0.45, 1.42, length(p * vec2(0.83, 1.0))); COLOR = vec4(0.0, 0.03 + scan * 0.4, 0.09 + scan, 0.055 + vignette * 0.29); }"
	var material := ShaderMaterial.new()
	material.shader = shader
	scanlines.material = material
	root.add_child(scanlines)
	scanlines.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)

func _build_menu() -> void:
	menu = _fullscreen()
	var backdrop := Color(0.005, 0.012, 0.04, 0.94)
	menu_shade = _panel(menu, backdrop)
	menu_header_shade = _panel(menu, backdrop)
	menu_divider = _line(menu, Vector2.ZERO, Vector2.ONE, Color("1e5f9e"))
	menu_brand = _label(menu, "N//F", 19, BLUE, true)
	menu_version = _label(menu, "BUILD 4.7.2  /  NODE 01", 11, MUTED)
	menu_eyebrow = _label(menu, "AN ENDLESS SIGNAL", 13, BLUE)
	menu_title_neon = _label(menu, "NEON", 58, PALE, true)
	menu_title_finity = _label(menu, "FINITY", 58, BLUE, true)
	menu_rule = _line(menu, Vector2(54, 290), Vector2(50, 3), BLUE)
	menu_subtitle = _label(menu, "The system is everywhere.\nYour only way out is forward.", 17, MUTED)
	menu_subtitle.add_theme_font_override("font", regular)
	menu_subtitle.add_theme_constant_override("line_spacing", 8)
	menu_start = _button(menu, "ENTER NEONFINITY   →", true)
	menu_start.size = Vector2(372, 56)
	menu_start.pressed.connect(func(): start_requested.emit())
	best_menu_label = _label(menu, "PERSONAL BEST  000000", 12, MUTED)
	menu_controls = _label(menu, "A D / ← →   SWITCH LANE     SPACE / ↑   JUMP\nS / ↓   SLIDE                 ESC   PAUSE", 11, MUTED)
	menu_controls.add_theme_constant_override("line_spacing", 9)
	sound_button = _button(menu, "SOUND  ON")
	sound_button.custom_minimum_size = Vector2(145, 34)
	sound_button.position = Vector2(54, 650)
	sound_button.size = Vector2(145, 34)
	sound_button.add_theme_font_size_override("font_size", 11)
	sound_button.pressed.connect(func(): sound_toggled.emit())
	motion_button = _button(menu, "MOTION  FULL")
	motion_button.custom_minimum_size = Vector2(170, 34)
	motion_button.position = Vector2(214, 650)
	motion_button.size = Vector2(170, 34)
	motion_button.add_theme_font_size_override("font_size", 11)
	motion_button.pressed.connect(func(): motion_toggled.emit())
	character_legend = _label(menu, "SELECT OPERATIVE", 11, MUTED)
	var group := ButtonGroup.new()
	for entry in GameConfig.characters():
		var button := _button(menu, entry.name)
		button.custom_minimum_size = Vector2(0, 50)
		button.add_theme_font_size_override("font_size", 11)
		button.toggle_mode = true
		button.button_group = group
		button.tooltip_text = entry.subtitle
		button.pressed.connect(func(): character_requested.emit(entry.id))
		character_buttons[entry.id] = button
	character_credit = _button(menu, "")
	character_credit.custom_minimum_size = Vector2.ZERO
	character_credit.add_theme_font_size_override("font_size", 10)
	character_credit.pressed.connect(_show_character_license)
	license_dialog = AcceptDialog.new()
	license_dialog.title = "Character credits and licence"
	root.add_child(license_dialog)
	license_text = TextEdit.new()
	license_text.editable = false
	license_text.wrap_mode = TextEdit.LINE_WRAPPING_BOUNDARY
	license_dialog.add_child(license_text)
	license_text.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	license_text.offset_top = 10
	license_text.offset_bottom = -60
	set_character_selection("operative", 0, 0)
	# Right-side world annotations.
	menu_node_tag = _label(menu, "●  LIVE SIMULATION", 12, BLUE)
	_place(menu_node_tag, Control.PRESET_TOP_RIGHT, Vector2(-245, 42), Vector2(200, 24))
	menu_sector = _label(menu, "SECTOR 07\nDATA STREAM / UNSTABLE", 12, MUTED)
	_place(menu_sector, Control.PRESET_BOTTOM_RIGHT, Vector2(-278, -95), Vector2(235, 50))
	menu_sector.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
	menu_hint = _label(menu, "NO END. NO EXIT. JUST RUN.", 12, BLUE)
	_place(menu_hint, Control.PRESET_BOTTOM_RIGHT, Vector2(-366, -46), Vector2(323, 24))
	apply_layout(false)

## Arrange screens for the current orientation, mirroring the web
## edition's responsive rules (web/src/style.css): on narrow/portrait
## viewports the web menu panel goes full-width with its content
## split around a clear live preview in portrait. The
## right-hand world annotations are dropped, the HUD shrinks (smaller
## score/distance, the speed block drops below the pause corner), the
## sector line moves down above the touch controls, and the footer
## motto is hidden on touch devices.
## Left/right display safe-area insets in viewport units. In landscape a
## Dynamic Island (or notch) intrudes from whichever edge it sits on; the
## menu panel hugs the left edge, so without this the island covers the
## menu's left column when it is on that side. Zero on displays without
## intrusions (and in headless test runs), leaving layouts untouched.
func _safe_insets() -> Vector2:
	var safe := DisplayServer.get_display_safe_area()
	var window_size := DisplayServer.window_get_size()
	if safe.size.x <= 0 or safe.size.y <= 0 or window_size.x <= 0:
		return Vector2.ZERO
	var viewport_size := get_viewport().get_visible_rect().size
	var to_viewport := viewport_size.x / float(window_size.x)
	var left := float(safe.position.x) * to_viewport
	var right := float(window_size.x - safe.position.x - safe.size.x) * to_viewport
	return Vector2(maxf(left, 0.0), maxf(right, 0.0))

func apply_layout(portrait: bool) -> void:
	if menu == null:
		return
	# Shift the whole menu inside the safe area: every menu child is
	# positioned relative to the menu rect, so insetting the rect moves
	# the left panel clear of a left-side island and pulls the right-hand
	# annotations in from a right-side one.
	var insets := _safe_insets()
	menu.offset_left = insets.x
	menu.offset_right = -insets.y
	var vp := get_viewport().get_visible_rect().size
	menu_header_shade.visible = portrait
	if portrait:
		# Leave the middle of the stage clear for the full-height idle pose.
		menu_header_shade.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
		menu_header_shade.anchor_bottom = 0.29
		menu_shade.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
		menu_shade.anchor_top = 0.56
		menu_divider.set_anchors_preset(Control.PRESET_RIGHT_WIDE)
		menu_divider.offset_left = -1
		menu_divider.offset_right = 0
		menu_divider.offset_top = 0
		menu_divider.offset_bottom = 0
	else:
		menu_shade.set_anchors_and_offsets_preset(Control.PRESET_LEFT_WIDE)
		menu_shade.offset_right = 510
		menu_divider.set_anchors_preset(Control.PRESET_LEFT_WIDE)
		menu_divider.offset_left = 509
		menu_divider.offset_right = 510
		menu_divider.offset_top = 0
		menu_divider.offset_bottom = 0
	# Use a portrait design viewport and touch-sized controls, rather than
	# shrinking a 1280-wide desktop panel into a phone screen.
	var scale_factor := 1.4 if portrait else 1.0
	var content_width := vp.x - 108.0 if portrait else 372.0
	var top := vp.y * 0.29 - 274.0 if portrait else maxf(100.0, (vp.y - 570.0) * 0.5)
	var title_size := 84 if portrait else 58
	menu_title_neon.add_theme_font_size_override("font_size", title_size)
	menu_title_finity.add_theme_font_size_override("font_size", title_size)
	menu_eyebrow.position = Vector2(54, top)
	menu_title_neon.position = Vector2(47, top + 36 * scale_factor)
	menu_title_finity.position = Vector2(47 + bold.get_string_size("NEON", HORIZONTAL_ALIGNMENT_LEFT, -1, title_size).x, top + 36 * scale_factor)
	menu_rule.position = Vector2(54, top + 122 * scale_factor)
	menu_subtitle.position = Vector2(54, top + 140 * scale_factor)
	menu_subtitle.add_theme_font_size_override("font_size", 24 if portrait else 17)
	menu_eyebrow.add_theme_font_size_override("font_size", 18 if portrait else 13)
	# Anchor the controls to the lower panel even on taller phone screens.
	if portrait:
		top = vp.y * 0.56 + 20.0 - 220 * scale_factor
	menu_start.position = Vector2(54, top + 220 * scale_factor)
	menu_start.size = Vector2(content_width, 80 if portrait else 56)
	menu_start.add_theme_font_size_override("font_size", 23 if portrait else 16)
	best_menu_label.position = Vector2(55, top + 290 * scale_factor)
	best_menu_label.add_theme_font_size_override("font_size", 18 if portrait else 12)
	character_legend.position = Vector2(54, top + 322 * scale_factor)
	character_legend.add_theme_font_size_override("font_size", 17 if portrait else 11)
	var index := 0
	for button in character_buttons.values():
		var width := (content_width - 16.0) / 3.0
		button.position = Vector2(54 + index * (width + 8), top + 344 * scale_factor)
		button.size = Vector2(width, 80 if portrait else 50)
		button.add_theme_font_size_override("font_size", 17 if portrait else 11)
		index += 1
	menu_controls.position = Vector2(54, top + 412 * scale_factor)
	menu_controls.add_theme_font_size_override("font_size", 16 if portrait else 11)
	sound_button.position = Vector2(54, top + 476 * scale_factor)
	motion_button.position = Vector2(54 + content_width * 0.5 + 8, top + 476 * scale_factor)
	for button in [sound_button, motion_button]:
		button.size = Vector2(content_width * 0.5 - 8, 60 if portrait else 34)
		button.add_theme_font_size_override("font_size", 18 if portrait else 11)
	character_credit.position = Vector2(54, top + 530 * scale_factor)
	character_credit.size = Vector2(content_width, 46 if portrait else 32)
	character_credit.add_theme_font_size_override("font_size", 15 if portrait else 10)
	menu_brand.position = Vector2(52, vp.y * 0.29 - 325.0 if portrait else 38.0)
	menu_version.position = Vector2(327, 43)
	menu_version.visible = not portrait
	menu_node_tag.visible = not portrait
	# The web hides its right-hand annotations entirely when narrow.
	menu_sector.visible = not portrait
	menu_hint.visible = not portrait
	# Game HUD: the sections that exist by the time this runs. The
	# in-game screens are built after the menu, so guard for the
	# apply_layout(false) that _build_menu performs.
	if score_label != null:
		if portrait:
			score_label.add_theme_font_size_override("font_size", 26)
			distance_label.add_theme_font_size_override("font_size", 20)
			speed_label.add_theme_font_size_override("font_size", 17)
			_place(speed_block, Control.PRESET_TOP_RIGHT, Vector2(-300, 96), Vector2(258, 90))
			_place(area_label, Control.PRESET_CENTER_BOTTOM, Vector2(-180, -178), Vector2(360, 24))
			hud_footer.visible = false
		else:
			score_label.add_theme_font_size_override("font_size", 34)
			distance_label.add_theme_font_size_override("font_size", 26)
			speed_label.add_theme_font_size_override("font_size", 20)
			_place(speed_block, Control.PRESET_TOP_RIGHT, Vector2(-300, 28), Vector2(258, 90))
			_place(area_label, Control.PRESET_CENTER_TOP, Vector2(-180, 94), Vector2(360, 24))
			hud_footer.visible = true

func set_area(code: String, title: String) -> void:
	area_label.text = "%s // %s" % [code, title]

func _build_game_hud() -> void:
	game_hud = _fullscreen()
	game_hud.mouse_filter = Control.MOUSE_FILTER_IGNORE
	var score_title := _label(game_hud, "SCORE", 11, MUTED)
	score_title.position = Vector2(42, 30)
	score_label = _label(game_hud, "000000", 34, PALE, true)
	score_label.position = Vector2(39, 48)
	var shard_icon := _label(game_hud, "◇", 28, BLUE, true)
	shard_icon.position = Vector2(42, 108)
	shard_label = _label(game_hud, "00", 20, BLUE, true)
	shard_label.position = Vector2(78, 111)
	magnet_label = _label(game_hud, "∪  MAGNET  //  8s", 14, CYAN, true)
	magnet_label.position = Vector2(42, 148)
	magnet_label.size = Vector2(260, 26)
	magnet_label.visible = false
	magnet_bar = _power_bar(CYAN)
	magnet_bar.position = Vector2(42, 178)
	magnet_bar.size = Vector2(220, 10)
	magnet_bar.max_value = MAGNET_SECONDS
	game_hud.add_child(magnet_bar)
	boost_label = _label(game_hud, "»  BOOST  //  6s", 14, AMBER, true)
	boost_label.position = Vector2(42, 200)
	boost_label.size = Vector2(260, 26)
	boost_label.visible = false
	boost_bar = _power_bar(AMBER)
	boost_bar.position = Vector2(42, 230)
	boost_bar.size = Vector2(220, 10)
	boost_bar.max_value = BOOST_SECONDS
	game_hud.add_child(boost_bar)
	var distance_title := _label(game_hud, "DISTANCE", 11, MUTED)
	_place(distance_title, Control.PRESET_CENTER_TOP, Vector2(-55, 30), Vector2(110, 20))
	distance_title.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	distance_label = _label(game_hud, "0000 m", 26, PALE, true)
	_place(distance_label, Control.PRESET_CENTER_TOP, Vector2(-100, 51), Vector2(200, 40))
	distance_label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	area_label = _label(game_hud, "SECTOR 07 // NEON CAUSEWAY", 14, BLUE)
	_place(area_label, Control.PRESET_CENTER_TOP, Vector2(-180, 94), Vector2(360, 24))
	area_label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	speed_block = Control.new()
	speed_block.mouse_filter = Control.MOUSE_FILTER_IGNORE
	game_hud.add_child(speed_block)
	_place(speed_block, Control.PRESET_TOP_RIGHT, Vector2(-300, 28), Vector2(258, 90))
	status_label = _label(speed_block, "●  SIGNAL STABLE", 11, BLUE)
	status_label.position = Vector2(0, 0)
	status_label.size = Vector2(210, 20)
	status_label.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
	speed_label = _label(speed_block, "18.0 m/s", 20, PALE, true)
	speed_label.position = Vector2(0, 26)
	speed_label.size = Vector2(210, 30)
	speed_label.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
	speed_bar = ProgressBar.new()
	speed_bar.position = Vector2(58, 65)
	speed_bar.size = Vector2(152, 3)
	speed_bar.max_value = 34.0
	speed_bar.value = 18.0
	speed_bar.show_percentage = false
	var bg := StyleBoxFlat.new()
	bg.bg_color = DIM
	var fill := StyleBoxFlat.new()
	fill.bg_color = BLUE
	speed_bar.add_theme_stylebox_override("background", bg)
	speed_bar.add_theme_stylebox_override("fill", fill)
	speed_block.add_child(speed_bar)
	var pause_button := _button(game_hud, "Ⅱ")
	pause_button.custom_minimum_size = Vector2(40, 40)
	_place(pause_button, Control.PRESET_TOP_RIGHT, Vector2(-67, 28), Vector2(40, 40))
	pause_button.pressed.connect(func(): pause_requested.emit())
	hud_footer = _label(game_hud, "STAY IN THE STREAM  //  COLLECT DATA  //  AVOID FIREWALLS", 11, MUTED)
	_place(hud_footer, Control.PRESET_CENTER_BOTTOM, Vector2(-330, -38), Vector2(660, 24))
	hud_footer.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	# Game-start announcements ("JACK IN / FOLLOW THE SIGNAL / RUN.")
	# float over the bright blue course, so blue type on it was
	# unreadable: near-white type with a dark outline on a dark
	# backing card keeps them legible over any sector palette.
	countdown_panel = _panel(game_hud, Color(0.008, 0.02, 0.06, 0.85), BLUE)
	_place(countdown_panel, Control.PRESET_CENTER, Vector2(-350, -145), Vector2(700, 110))
	countdown_panel.visible = false
	countdown_label = _label(game_hud, "", 44, PALE, true)
	_place(countdown_label, Control.PRESET_CENTER, Vector2(-350, -145), Vector2(700, 110))
	countdown_label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	countdown_label.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	countdown_label.add_theme_color_override("font_outline_color", Color(0.0, 0.02, 0.07, 1.0))
	countdown_label.add_theme_constant_override("outline_size", 12)

func _build_pause() -> void:
	pause_screen = _fullscreen()
	var shade := _panel(pause_screen, Color(0.0, 0.008, 0.03, 0.88))
	shade.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	var box := _panel(pause_screen, Color("040b1c"), DIM)
	_place(box, Control.PRESET_CENTER, Vector2(-245, -210), Vector2(490, 420))
	var eyebrow := _label(box, "// SIMULATION SUSPENDED", 12, BLUE)
	eyebrow.position = Vector2(42, 34)
	var title := _label(box, "PAUSED", 42, PALE, true)
	title.position = Vector2(38, 70)
	var copy := _label(box, "Take a breath. The code can wait.", 14, MUTED)
	copy.position = Vector2(42, 137)
	copy.add_theme_font_override("font", regular)
	var resume := _button(box, "RESUME RUN   →", true)
	resume.position = Vector2(42, 199)
	resume.size = Vector2(406, 52)
	resume.pressed.connect(func(): resume_requested.emit())
	var restart := _button(box, "RESTART")
	restart.custom_minimum_size = Vector2(194, 46)
	restart.position = Vector2(42, 266)
	restart.size = Vector2(194, 46)
	restart.pressed.connect(func(): restart_requested.emit())
	var menu_button := _button(box, "MAIN MENU")
	menu_button.custom_minimum_size = Vector2(196, 46)
	menu_button.position = Vector2(252, 266)
	menu_button.size = Vector2(196, 46)
	menu_button.pressed.connect(func(): quit_to_menu_requested.emit())
	var hint := _label(box, "ESC TO RESUME", 11, MUTED)
	hint.position = Vector2(42, 350)

func _build_game_over() -> void:
	game_over = _fullscreen()
	var shade := _panel(game_over, Color(0.0, 0.006, 0.025, 0.9))
	shade.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	var box := _panel(game_over, Color("040b1c"), DIM)
	_place(box, Control.PRESET_CENTER, Vector2(-290, -258), Vector2(580, 516))
	var eyebrow := _label(box, "// CONNECTION TERMINATED", 12, BLUE)
	eyebrow.position = Vector2(46, 32)
	var title := _label(box, "SIGNAL LOST", 42, PALE, true)
	title.position = Vector2(41, 68)
	new_best_label = _label(box, "NEW PERSONAL BEST", 12, BLUE, true)
	new_best_label.position = Vector2(369, 44)
	var score_title := _label(box, "FINAL SCORE", 11, MUTED)
	score_title.position = Vector2(46, 139)
	final_score_label = _label(box, "000000", 48, BLUE, true)
	final_score_label.position = Vector2(41, 157)
	_line(box, Vector2(46, 230), Vector2(488, 1))
	var d_title := _label(box, "DISTANCE", 11, MUTED)
	d_title.position = Vector2(46, 254)
	final_distance_label = _label(box, "0 m", 22, PALE, true)
	final_distance_label.position = Vector2(43, 277)
	var s_title := _label(box, "DATA SHARDS", 11, MUTED)
	s_title.position = Vector2(225, 254)
	final_shards_label = _label(box, "0", 22, PALE, true)
	final_shards_label.position = Vector2(222, 277)
	var b_title := _label(box, "PERSONAL BEST", 11, MUTED)
	b_title.position = Vector2(397, 254)
	final_best_label = _label(box, "0", 22, PALE, true)
	final_best_label.position = Vector2(394, 277)
	var retry := _button(box, "RE-ENTER NEONFINITY   →", true)
	retry.position = Vector2(46, 347)
	retry.size = Vector2(488, 54)
	retry.pressed.connect(func(): restart_requested.emit())
	var menu_button := _button(box, "RETURN TO MAIN MENU")
	menu_button.position = Vector2(46, 417)
	menu_button.size = Vector2(488, 44)
	menu_button.pressed.connect(func(): quit_to_menu_requested.emit())

func _build_touch_controls() -> void:
	touch_controls = _fullscreen()
	touch_controls.mouse_filter = Control.MOUSE_FILTER_IGNORE
	var left := _button(touch_controls, "←")
	left.custom_minimum_size = Vector2(64, 58)
	_place(left, Control.PRESET_BOTTOM_LEFT, Vector2(28, -92), Vector2(64, 58))
	left.pressed.connect(func(): lane_requested.emit(-1))
	var right := _button(touch_controls, "→")
	right.custom_minimum_size = Vector2(64, 58)
	_place(right, Control.PRESET_BOTTOM_LEFT, Vector2(104, -92), Vector2(64, 58))
	right.pressed.connect(func(): lane_requested.emit(1))
	var slide_button := _button(touch_controls, "SLIDE")
	slide_button.custom_minimum_size = Vector2(76, 58)
	_place(slide_button, Control.PRESET_BOTTOM_RIGHT, Vector2(-196, -92), Vector2(76, 58))
	slide_button.pressed.connect(func(): slide_requested.emit())
	var jump_button := _button(touch_controls, "JUMP", true)
	jump_button.custom_minimum_size = Vector2(76, 58)
	_place(jump_button, Control.PRESET_BOTTOM_RIGHT, Vector2(-104, -92), Vector2(76, 58))
	jump_button.pressed.connect(func(): jump_requested.emit())
	touch_controls.visible = DisplayServer.is_touchscreen_available()

func set_character_selection(id: String, shards: int, best: int) -> void:
	selected_character = GameConfig.character(id).id
	for entry in GameConfig.characters():
		var button: Button = character_buttons[entry.id]
		button.disabled = not GameConfig.is_unlocked(entry, shards, best)
		button.set_pressed_no_signal(entry.id == selected_character)
		button.tooltip_text = entry.unlockLabel if button.disabled else entry.subtitle
	character_credit.text = GameConfig.character(selected_character).credit

func _show_character_license() -> void:
	var entry := GameConfig.character(selected_character)
	license_text.text = FileAccess.get_file_as_string("res://assets/models/" + str(entry.license))
	var viewport := get_viewport().get_visible_rect().size
	license_dialog.popup_centered_clamped(Vector2i(minf(680.0, viewport.x * 0.85), minf(600.0, viewport.y * 0.8)))

func show_menu(best: int) -> void:
	instability_remaining = 0.0
	magnet_label.visible = false
	boost_label.visible = false
	magnet_bar.visible = false
	boost_bar.visible = false
	menu.visible = true
	game_hud.visible = false
	pause_screen.visible = false
	game_over.visible = false
	touch_controls.visible = false
	best_menu_label.text = "PERSONAL BEST  %06d" % best

func show_game() -> void:
	menu.visible = false
	game_hud.visible = true
	pause_screen.visible = false
	game_over.visible = false
	touch_controls.visible = DisplayServer.is_touchscreen_available()

func show_pause() -> void:
	pause_screen.visible = true
	touch_controls.visible = false

func hide_pause() -> void:
	pause_screen.visible = false
	touch_controls.visible = DisplayServer.is_touchscreen_available()

func show_results(score: int, distance: int, shards: int, best: int, is_best: bool) -> void:
	instability_remaining = 0.0
	magnet_label.visible = false
	boost_label.visible = false
	magnet_bar.visible = false
	boost_bar.visible = false
	game_hud.visible = false
	touch_controls.visible = false
	game_over.visible = true
	final_score_label.text = "%06d" % score
	final_distance_label.text = "%d m" % distance
	final_shards_label.text = "%02d" % shards
	final_best_label.text = "%06d" % best
	new_best_label.visible = is_best

func update_stats(score: int, distance: int, shards: int, speed: float, stumble_remaining: float = 0.0, magnet_remaining: float = 0.0, boost_remaining: float = 0.0) -> void:
	score_label.text = "%06d" % score
	distance_label.text = "%04d m" % distance
	shard_label.text = "%02d" % shards
	speed_label.text = "%.1f m/s" % speed
	speed_label.add_theme_color_override("font_color", AMBER if boost_remaining > 0.0 else PALE)
	speed_bar.value = speed
	magnet_label.visible = magnet_remaining > 0.0
	magnet_label.text = "∪  MAGNET  //  %ds" % ceili(magnet_remaining)
	magnet_bar.visible = magnet_remaining > 0.0
	magnet_bar.value = magnet_remaining
	boost_label.visible = boost_remaining > 0.0
	boost_label.text = "»  BOOST  //  %ds" % ceili(boost_remaining)
	boost_bar.visible = boost_remaining > 0.0
	boost_bar.value = boost_remaining
	instability_remaining = maxf(0.0, stumble_remaining)
	var unstable := stumble_remaining > 0.0
	status_label.text = "●  CONNECTION UNSTABLE // %ds" % ceili(stumble_remaining) if unstable else "●  SIGNAL STABLE"
	status_label.add_theme_color_override("font_color", AMBER if unstable else BLUE)

func show_toast(text: String, duration: float = 1.0) -> void:
	toast.text = text
	toast_time = duration
	toast.modulate.a = 1.0

func begin_countdown() -> void:
	countdown_time = 2.6
	countdown_label.text = "JACK IN"

func set_sound(enabled: bool) -> void:
	sound_enabled = enabled
	sound_button.text = "SOUND  ON" if enabled else "SOUND  OFF"

func set_reduced_motion(enabled: bool) -> void:
	reduced_motion = enabled
	motion_button.text = "MOTION  LOW" if enabled else "MOTION  FULL"

func _process(delta: float) -> void:
	if toast_time > 0.0:
		toast_time -= delta
		toast.modulate.a = minf(1.0, toast_time * 3.0)
	else:
		toast.text = ""
		toast.modulate.a = 0.0
	toast_panel.modulate.a = toast.modulate.a
	if countdown_time > 0.0:
		countdown_time -= delta
		if countdown_time > 1.65:
			countdown_label.text = "JACK IN"
		elif countdown_time > 0.75:
			countdown_label.text = "FOLLOW THE SIGNAL"
		elif countdown_time > 0.0:
			countdown_label.text = "RUN."
		else:
			countdown_label.text = ""
	countdown_panel.visible = countdown_label.text != ""
	flash.color.a = lerpf(flash.color.a, 0.0, 1.0 - exp(-delta * 8.0))
	if instability_remaining > 0.0:
		instability_pulse_time += delta
		var pulse := 0.025 if reduced_motion else 0.025 + 0.035 * (0.5 + 0.5 * sin(instability_pulse_time * 6.0))
		flash.color = Color(1.0, 0.82, 0.4, maxf(flash.color.a, pulse))
	else:
		instability_pulse_time = 0.0

func impact() -> void:
	flash.color = Color(0.48, 0.32, 1.0, 0.3 if not reduced_motion else 0.12)

func pickup() -> void:
	flash.color = Color(0.18, 0.52, 1.0, 0.075)
