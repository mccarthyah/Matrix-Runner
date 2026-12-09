extends SceneTree
## CPU-only world/entity update probe; excludes rendering, loading and the rest
## of gameplay. Run in a headless build, or use the visual profiler for GPU cost:
## godot --headless --path . --script res://tools/profile_world_updates.gd -- 150

const World = preload("res://scripts/world_environment.gd")
const Entity = preload("res://scripts/entities.gd")
const SAMPLES := 600
const WARMUP := 60

func _initialize() -> void:
	call_deferred("_run")

func _run() -> void:
	var args := OS.get_cmdline_user_args()
	var count := clampi(int(args[0]), 1, 1000) if not args.is_empty() else 150
	var world := World.new()
	root.add_child(world)
	var entities: Array[Node3D] = []
	for i in count:
		var entity := Entity.new()
		root.add_child(entity)
		entity.configure(Entity.Kind.SHARD if i % 3 else Entity.Kind.BARRIER, i % 3, -float(i) * 150.0 / count)
		entities.append(entity)
	for trial in 3:
		var times: Array[float] = []
		for frame in SAMPLES + WARMUP:
			var start := Time.get_ticks_usec()
			world.advance(34.0 / 60.0, 1.0 / 60.0)
			for entity in entities:
				if entity.position.z > 12.0:
					entity.position.z -= 150.0
				entity.advance(34.0 / 60.0, 1.0 / 60.0)
			if frame >= WARMUP:
				times.append(float(Time.get_ticks_usec() - start) / 1000.0)
		times.sort()
		var total := 0.0
		for value in times:
			total += value
		print("WORLD_UPDATE_CPU entities=%d trial=%d avg=%.3fms p95=%.3fms p99=%.3fms" % [count, trial + 1, total / SAMPLES, times[570], times[594]])
	world.free()
	for entity in entities:
		entity.free()
	quit()
