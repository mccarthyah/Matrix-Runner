extends Node
## Tiny procedural sound palette; all audio is generated locally at runtime.

var players: Array[AudioStreamPlayer] = []
var sounds: Dictionary = {}
var enabled := true

func _ready() -> void:
	sounds.pickup = _tone(880.0, 0.11, 0.28, true)
	sounds.powerup = _tone(420.0, 0.32, 0.32, true)
	sounds.smash = _tone(105.0, 0.18, 0.32, false)
	sounds.jump = _tone(240.0, 0.18, 0.22, true)
	sounds.slide = _tone(130.0, 0.16, 0.16, false)
	sounds.move = _tone(170.0, 0.055, 0.10, false)
	sounds.hit = _tone(58.0, 0.6, 0.5, false)
	sounds.start = _tone(330.0, 0.42, 0.20, true)
	sounds.click = _tone(520.0, 0.07, 0.12, false)
	for i in 8:
		var player := AudioStreamPlayer.new()
		add_child(player)
		players.append(player)

func play(sound_name: String) -> void:
	# The dummy headless audio driver has no mixer to release active playbacks.
	if DisplayServer.get_name() == "headless":
		return
	if not enabled or not sounds.has(sound_name):
		return
	for player in players:
		if not player.playing:
			player.stream = sounds[sound_name]
			player.play()
			return

func stop_all() -> void:
	for player in players:
		player.stop()
		player.stream = null

func _exit_tree() -> void:
	stop_all()
	sounds.clear()

func _tone(frequency: float, duration: float, volume: float, sweep: bool) -> AudioStreamWAV:
	var sample_rate := 22050
	var sample_count := int(duration * sample_rate)
	var bytes := PackedByteArray()
	bytes.resize(sample_count * 2)
	for i in sample_count:
		var t := float(i) / sample_rate
		var progress := t / duration
		var f := frequency * (1.0 + progress * (0.9 if sweep else -0.35))
		var envelope := sin(PI * progress) * (1.0 - progress * 0.45)
		var wave := sin(TAU * f * t) * 0.72 + sin(TAU * f * 2.01 * t) * 0.18
		if not sweep:
			wave += sin(TAU * f * 0.49 * t) * 0.18
		var sample := int(clampf(wave * envelope * volume, -1.0, 1.0) * 32767.0)
		bytes.encode_s16(i * 2, sample)
	var wav := AudioStreamWAV.new()
	wav.format = AudioStreamWAV.FORMAT_16_BITS
	wav.mix_rate = sample_rate
	wav.stereo = false
	wav.data = bytes
	return wav
