extends RefCounted
## Shared product settings consumed by Godot and the Three.js edition.
static var _data: Dictionary = {}

static func data() -> Dictionary:
	if _data.is_empty():
		_data = JSON.parse_string(FileAccess.get_file_as_string("res://assets/game_config.json"))
	return _data

static func characters() -> Array:
	return data().characters

static func character(id: String) -> Dictionary:
	for entry in characters():
		if entry.id == id:
			return entry
	return characters()[0]

static func is_unlocked(entry: Dictionary, shards: int, best: int) -> bool:
	if data().unlock_all or entry.unlock is String and entry.unlock == "default":
		return true
	if entry.unlock is Dictionary:
		return (entry.unlock.has("shards") and shards >= entry.unlock.shards) or (entry.unlock.has("best") and best >= entry.unlock.best)
	return false
