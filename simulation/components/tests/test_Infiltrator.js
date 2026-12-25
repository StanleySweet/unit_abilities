Engine.LoadHelperScript("FSM.js");
Engine.LoadHelperScript("Player.js");
Engine.LoadHelperScript("Position.js");
Engine.LoadHelperScript("Sound.js");
for (const name of ["Auras", "Builder", "BuildingAI", "Capturable", "Diplomacy", "Garrisonable", "Resistance",
	"Formation", "Heal", "Health", "Pack", "ResourceSupply", "Turretable"])
	Engine.LoadComponentScript("interfaces/" + name + ".js");
Engine.LoadComponentScript("interfaces/Infiltrator.js");
Engine.LoadComponentScript("interfaces/InfiltrationEntrance.js");
Engine.LoadComponentScript("interfaces/InfiltrationManager.js");
Engine.LoadComponentScript("interfaces/Player.js");
Engine.LoadComponentScript("interfaces/PlayerManager.js");
Engine.LoadComponentScript("interfaces/ModifiersManager.js");
Engine.LoadComponentScript("interfaces/ResourceGatherer.js");
Engine.LoadComponentScript("interfaces/StatusBars.js");
Engine.LoadComponentScript("interfaces/Timer.js");
Engine.LoadComponentScript("interfaces/UnitAI.js");
Engine.LoadComponentScript("UnitAI.js");
Engine.LoadComponentScript("Infiltrator.js");
Engine.LoadComponentScript("ZZZ_UnitAIInfiltration.js");
Engine.LoadComponentScript("Timer.js");

const cmpTimer = ConstructComponent(SYSTEM_ENTITY, "Timer");
const thief = 401;
const target = 402;
const enemyPlayer = 403;

let regenerated = 0;
let jumpedTo = undefined;
let carrying = [];
let inWorld = true;
let movedOutOfWorld = 0;
let registered = undefined;
let unregistered = undefined;
let targetRegenerated = 0;
const enemyResources = { "metal": 20 };
let addedEntities = [];
let destroyedEntities = [];
const originalAddEntity = Engine.AddEntity;
const originalDestroyEntity = Engine.DestroyEntity;
Engine.AddEntity = template =>
{
	addedEntities.push(template);
	return 900 + addedEntities.length;
};
Engine.DestroyEntity = entity => destroyedEntities.push(entity);

AddMock(SYSTEM_ENTITY, IID_PlayerManager, {
	"GetPlayerByID": playerID => playerID == 9 ? enemyPlayer : INVALID_ENTITY
});

AddMock(enemyPlayer, IID_Player, {
	"GetResourceCounts": () => enemyResources
});

AddMock(SYSTEM_ENTITY, IID_InfiltrationManager, {
	"Register": (targetEntity, sourceEntity, startTime, duration) =>
		registered = { "target": targetEntity, "source": sourceEntity, "startTime": startTime, "duration": duration },
	"Unregister": (targetEntity, sourceEntity) =>
		unregistered = { "target": targetEntity, "source": sourceEntity }
});

// The real UnitAI drives the states; only the engine side is mocked.
AddMock(SYSTEM_ENTITY, IID_RangeManager, {
	"CreateActiveQuery": () => 1,
	"EnableActiveQuery": () => {},
	"DisableActiveQuery": () => {},
	"DestroyActiveQuery": () => {},
	"ResetActiveQuery": () => [],
	"GetEntityFlagMask": () => 0
});

let walks = [];
const createUnitAI = entity =>
{
	AddMock(entity, IID_UnitMotion, {
		"GetWalkSpeed": () => 10,
		"SetSpeedMultiplier": () => {},
		"SetAcceleration": () => {},
		"MoveToPointRange": (x, z) =>
		{
			walks.push([x, z]);
			return true;
		},
		"StopMoving": () => {},
		"SetFacePointAfterMove": () => {},
		"GetFacePointAfterMove": () => true,
		"GetPassabilityClassName": () => "default"
	});
	const cmpUnitAI = ConstructComponent(entity, "UnitAI", {
		"FormationController": "false",
		"DefaultStance": "passive"
	});
	cmpUnitAI.OnCreate();
	return cmpUnitAI;
};
let visionModifiers = [];
AddMock(SYSTEM_ENTITY, IID_ModifiersManager, {
	"AddModifiers": (id, modifiers, entity) => visionModifiers.push([modifiers["Vision/Range"][0].replace, entity])
});

AddMock(thief, IID_Vision, {
	"GetRange": () => 32
});

AddMock(thief, IID_StatusBars, {
	"RegenerateSprites": () => ++regenerated
});

AddMock(thief, IID_Ownership, {
	"GetOwner": () => 1
});

AddMock(thief, IID_ResourceGatherer, {
	"DropResources": () => carrying = [],
	"GiveResources": resources => carrying = resources
});

AddMock(thief, IID_Position, {
	"IsInWorld": () => inWorld,
	"GetPosition2D": () => new Vector2D(10, 10),
	"MoveOutOfWorld": () =>
	{
		inWorld = false;
		++movedOutOfWorld;
	},
	"JumpTo": (x, z) =>
	{
		inWorld = true;
		jumpedTo = [x, z];
	}
});

AddMock(901, IID_Ownership, {
	"SetOwner": () => {}
});

AddMock(901, IID_Position, {
	"JumpTo": () => {}
});

AddMock(target, IID_Position, {
	"IsInWorld": () => true,
	"GetPosition2D": () => new Vector2D(12, 10)
});

AddMock(target, IID_StatusBars, {
	"RegenerateSprites": () => ++targetRegenerated
});

AddMock(target, IID_Ownership, {
	"GetOwner": () => 9
});

createUnitAI(thief);
const cmpInfiltrator = ConstructComponent(thief, "Infiltrator");
TS_ASSERT(cmpInfiltrator.StartInfiltration(target, {
	"duration": 5000,
	"resourceType": "metal",
	"amount": 7,
	"escapeDistance": 6
}));
TS_ASSERT(cmpInfiltrator.IsInfiltrating());
TS_ASSERT_EQUALS(cmpInfiltrator.GetStolenFrom(), 9);
TS_ASSERT_EQUALS(movedOutOfWorld, 1);
TS_ASSERT(!inWorld);
TS_ASSERT_EQUALS(registered.target, target);
TS_ASSERT_EQUALS(registered.source, thief);
TS_ASSERT(regenerated > 0);
TS_ASSERT(targetRegenerated > 0);
TS_ASSERT_UNEVAL_EQUALS(addedEntities, ["special/unit_abilities/infiltrator_revealer"]);

// Repeating timers fire once per update, so step like the game does.
const run = seconds =>
{
	for (let i = 0; i < Math.round(seconds * 5); ++i)
		cmpTimer.OnUpdate({ "turnLength": 0.2 });
};

run(2.6);
TS_ASSERT(cmpInfiltrator.GetProgress() > 0);
TS_ASSERT(cmpInfiltrator.GetProgress() < 1);

run(2.6);
TS_ASSERT(!cmpInfiltrator.IsInfiltrating());
TS_ASSERT_UNEVAL_EQUALS(carrying, [{
	"type": "metal",
	"amount": 7
}]);
TS_ASSERT_EQUALS(enemyResources.metal, 13);
TS_ASSERT(inWorld);
TS_ASSERT_EQUALS(unregistered.target, target);
TS_ASSERT_EQUALS(unregistered.source, thief);
TS_ASSERT_UNEVAL_EQUALS(jumpedTo, [10, 10]);
TS_ASSERT_UNEVAL_EQUALS(walks, [[4, 10]]);
TS_ASSERT_UNEVAL_EQUALS(visionModifiers, [[32, 901]]);
TS_ASSERT_UNEVAL_EQUALS(destroyedEntities, [901]);

// Entrance data: pathfind to the first waypoint, walk through, vanish, walk back out.
const scriptedThief = 404;
const scriptedTarget = 405;
let position = new Vector2D(5, 10);
let inside = false;
let standing = true;
let solid = true;
let controllable = true;
let loot = 0;

AddMock(SYSTEM_ENTITY, IID_InfiltrationManager, {
	"Register": () => {},
	"Unregister": () => {}
});
AddMock(scriptedThief, IID_Identity, {
	"IsControllable": () => controllable,
	"SetControllable": value => controllable = value
});
AddMock(scriptedThief, IID_Obstruction, {
	"SetActive": value => solid = value
});
AddMock(scriptedThief, IID_Ownership, {
	"GetOwner": () => 1
});
AddMock(scriptedThief, IID_ResourceGatherer, {
	"DropResources": () => {},
	"GiveResources": resources => loot += resources[0].amount
});
AddMock(scriptedThief, IID_Position, {
	"IsInWorld": () => !inside,
	"GetPosition2D": () => position,
	"MoveOutOfWorld": () => inside = true,
	"MoveAndTurnTo": (x, z) => position = new Vector2D(x, z),
	"JumpTo": (x, z) =>
	{
		inside = false;
		position = new Vector2D(x, z);
	}
});
for (const marker of [902, 903])
{
	AddMock(marker, IID_Ownership, { "SetOwner": () => {} });
	AddMock(marker, IID_Position, { "JumpTo": () => {} });
}
AddMock(scriptedTarget, IID_Position, {
	"IsInWorld": () => standing,
	"GetPosition2D": () => new Vector2D(20, 10)
});
AddMock(scriptedTarget, IID_Ownership, {
	"GetOwner": () => 9
});
AddMock(scriptedTarget, IID_InfiltrationEntrance, {
	"GetEntryPath": () => [new Vector2D(11, 10), new Vector2D(14, 10)],
	"GetExitPath": () => [new Vector2D(14, 10), new Vector2D(11, 10)]
});

const loot_ = { "duration": 5000, "resourceType": "metal", "amount": 3 };
const unitAI = createUnitAI(scriptedThief);
const scripted = ConstructComponent(scriptedThief, "Infiltrator");
const arrive = () => unitAI.OnMotionUpdate({ "likelySuccess": true });
const state = () => unitAI.GetCurrentState();

walks = [];
TS_ASSERT(scripted.StartInfiltration(scriptedTarget, loot_));
TS_ASSERT_EQUALS(state(), "INDIVIDUAL.INFILTRATE.APPROACHING");
TS_ASSERT_UNEVAL_EQUALS(walks, [[11, 10]]);
TS_ASSERT(solid && controllable);
position = new Vector2D(11, 10);
arrive();
TS_ASSERT_EQUALS(state(), "INDIVIDUAL.INFILTRATE.ENTERING");
TS_ASSERT(!solid && !controllable);
run(0.2);
TS_ASSERT(position.x > 11 && position.x < 14);
// Being shot at does not pull the unit out of the walk.
unitAI.OnAttacked({ "attacker": 77 });
TS_ASSERT_EQUALS(state(), "INDIVIDUAL.INFILTRATE.ENTERING");
run(0.2);
TS_ASSERT_EQUALS(state(), "INDIVIDUAL.INFILTRATE.HIDDEN");
TS_ASSERT(inside && !controllable);
run(5);
TS_ASSERT_EQUALS(state(), "INDIVIDUAL.INFILTRATE.EXITING");
TS_ASSERT(!inside);
run(0.4);
TS_ASSERT_EQUALS(state(), "INDIVIDUAL.IDLE");
TS_ASSERT_EQUALS(position.x, 11);
TS_ASSERT(!scripted.IsInfiltrating());
TS_ASSERT(solid && controllable);
TS_ASSERT_EQUALS(loot, 3);

// Building destroyed while the unit is inside: out again, no loot.
TS_ASSERT(scripted.StartInfiltration(scriptedTarget, loot_));
arrive();
run(0.4);
TS_ASSERT(inside);
standing = false;
run(0.6);
TS_ASSERT(!inside);
TS_ASSERT(!scripted.IsInfiltrating());
TS_ASSERT_EQUALS(loot, 3);

// Another order while approaching wins.
standing = true;
position = new Vector2D(5, 10);
TS_ASSERT(scripted.StartInfiltration(scriptedTarget, loot_));
unitAI.Stop();
TS_ASSERT_EQUALS(state(), "INDIVIDUAL.IDLE");
TS_ASSERT(!scripted.IsInfiltrating());

// Orders forced on a hidden unit (ownership change, triggers) bring it back.
position = new Vector2D(11, 10);
TS_ASSERT(scripted.StartInfiltration(scriptedTarget, loot_));
arrive();
run(0.4);
TS_ASSERT(inside);
unitAI.Stop();
TS_ASSERT(!inside && solid && controllable);
TS_ASSERT(!scripted.IsInfiltrating());

// Blocked far from the door: give up.
position = new Vector2D(1, 10);
TS_ASSERT(scripted.StartInfiltration(scriptedTarget, loot_));
unitAI.OnMotionUpdate({ "likelyFailure": true });
TS_ASSERT(!scripted.IsInfiltrating());
TS_ASSERT(!inside && solid);

// A front order that finishes at once leaves the infiltration where it was.
position = new Vector2D(11, 10);
loot = 0;
TS_ASSERT(scripted.StartInfiltration(scriptedTarget, loot_));
arrive();
run(5.4);
TS_ASSERT_EQUALS(state(), "INDIVIDUAL.INFILTRATE.EXITING");
unitAI.PushOrderFront("Cheer", {});
TS_ASSERT_EQUALS(state(), "INDIVIDUAL.INFILTRATE.EXITING");
run(0.6);
TS_ASSERT_EQUALS(state(), "INDIVIDUAL.IDLE");
TS_ASSERT_EQUALS(loot, 3);

// A front order that takes over cancels it, nothing resumes afterwards.
position = new Vector2D(5, 10);
TS_ASSERT(scripted.StartInfiltration(scriptedTarget, loot_));
unitAI.PushOrderFront("Walk", { "x": 1, "z": 1, "force": true });
TS_ASSERT(!scripted.IsInfiltrating());
unitAI.FinishOrder();
TS_ASSERT_EQUALS(state(), "INDIVIDUAL.IDLE");
TS_ASSERT(!inside);

// Interrupted inside the footprint: put back at the door.
position = new Vector2D(11, 10);
TS_ASSERT(scripted.StartInfiltration(scriptedTarget, loot_));
arrive();
run(0.2);
TS_ASSERT(position.x > 11);
unitAI.Stop();
TS_ASSERT_EQUALS(position.x, 11);
TS_ASSERT(solid && controllable);

Engine.AddEntity = originalAddEntity;
Engine.DestroyEntity = originalDestroyEntity;

AddMock(704, IID_Position, {
	"IsInWorld": () => true,
	"GetPosition2D": () => new Vector2D(20, 30),
	"GetRotation": () => ({ "y": Math.PI / 2 })
});
const rotated = ConstructComponent(704, "InfiltrationEntrance", { "EntryWaypoints": "0 8" }).GetEntryPath()[0];
TS_ASSERT_EQUALS(Math.round(rotated.x), 28);
TS_ASSERT_EQUALS(Math.round(rotated.y), 30);
