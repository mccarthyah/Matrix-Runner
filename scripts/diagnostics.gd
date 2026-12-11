class_name Diagnostics
extends Logger

## Field diagnostics for our own code. Play Console's "missing debug
## symbols" warning only concerns the engine's native library (whose
## official template ships stripped); GDScript errors are the failures
## we can actually act on, and on a phone they normally vanish into
## logcat. This logger captures every script error with its full
## GDScript backtrace plus a short breadcrumb trail of recent gameplay
## events into user://diagnostics.log, so a bad session on any device
## leaves a readable record behind. The file rotates at ~200 KB and
## holds only local data - nothing is transmitted anywhere.

const LOG_PATH := "user://diagnostics.log"
const MAX_LOG_BYTES := 200000
const MAX_CRUMBS := 60

static var _instance: Diagnostics = null
static var _crumbs: Array = []

static func install() -> void:
	if _instance != null:
		return
	_instance = Diagnostics.new()
	OS.add_logger(_instance)
	_instance._write_session_header()
	note("boot")

## Record a gameplay breadcrumb (run start, character pick, death...).
## Cheap: an in-memory ring buffer, dumped only when an error lands.
static func note(event: String) -> void:
	_crumbs.append("%8.2fs  %s" % [Time.get_ticks_msec() / 1000.0, event])
	while _crumbs.size() > MAX_CRUMBS:
		_crumbs.pop_front()

func _write_session_header() -> void:
	var existing := FileAccess.open(LOG_PATH, FileAccess.READ)
	if existing != null and existing.get_length() > MAX_LOG_BYTES:
		existing.close()
		var fresh := FileAccess.open(LOG_PATH, FileAccess.WRITE)
		if fresh != null:
			fresh.close()
	elif existing != null:
		existing.close()
	_append("=== session %s | %s | engine %s ===" % [
		Time.get_datetime_string_from_system(),
		OS.get_name(),
		str(Engine.get_version_info().get("string", "?")),
	])

func _log_error(function: String, file: String, line: int, code: String,
		rationale: String, editor_notify: bool, error_type: ErrorType,
		script_backtraces: Array[ScriptBacktrace]) -> void:
	const KINDS: Array[String] = ["ERROR", "WARNING", "SCRIPT", "SHADER"]
	var kind: String = KINDS[mini(error_type, 3)]
	var entry := "[%s] %s in %s (%s:%d): %s" % [
		kind, rationale, function, file, line, code]
	for backtrace in script_backtraces:
		for frame in backtrace.get_frame_count():
			entry += "\n    at %s (%s:%d)" % [
				backtrace.get_frame_function(frame),
				backtrace.get_frame_file(frame),
				backtrace.get_frame_line(frame)]
	if not _crumbs.is_empty():
		entry += "\n  recent events:"
		for crumb in _crumbs.slice(maxi(0, _crumbs.size() - 20)):
			entry += "\n    " + str(crumb)
	_append(entry)

func _log_message(_message: String, _error: bool) -> void:
	pass

func _append(text: String) -> void:
	var log_file := FileAccess.open(LOG_PATH, FileAccess.READ_WRITE)
	if log_file == null:
		log_file = FileAccess.open(LOG_PATH, FileAccess.WRITE)
	if log_file == null:
		return
	log_file.seek_end()
	log_file.store_line(text)
	log_file.close()
