function Infiltrator() {}

Infiltrator.prototype.Schema = "<empty/>";

Infiltrator.prototype.Init = function()
{
	this.active = false;
	this.target = INVALID_ENTITY;
	this.startTime = 0;
	this.duration = 0;
	this.resourceType = "";
	this.amount = 0;
	this.escapeDistance = 8;
	this.stolenFrom = INVALID_PLAYER;
	this.hiddenPosition = undefined;
	this.phase = "idle";
	this.entryPath = [];
	this.exitPath = [];
	this.pathIndex = 0;
	this.pathProximity = 0.75;
	// Furthest the unit may stall from the first waypoint and still walk in.
	this.doorReach = 5;
	this.pathThen = "";
	this.restore = undefined;
	this.hiddenVisionMarker = INVALID_ENTITY;
};

Infiltrator.prototype.IsInfiltrating = function()
{
	return this.active;
};

Infiltrator.prototype.GetProgress = function()
{
	if (!this.active || !this.duration)
		return 0;

	if (this.phase != "hidden")
		return 0;

	const cmpTimer = Engine.QueryInterface(SYSTEM_ENTITY, IID_Timer);
	if (!cmpTimer)
		return 0;

	return Math.max(0, Math.min(1, (cmpTimer.GetTime() - this.startTime) / this.duration));
};

Infiltrator.prototype.GetStolenFrom = function()
{
	return this.stolenFrom;
};

Infiltrator.prototype.DebugWarn = function(stage, details)
{
	return;
};

Infiltrator.prototype.StartInfiltration = function(target, data)
{
	if (this.active || target === undefined || target == INVALID_ENTITY)
	{
		this.DebugWarn("start-rejected",
			"requestedTarget=" + target + " reason=" + (this.active ? "already-active" : "invalid-target"));
		return false;
	}

	const cmpTimer = Engine.QueryInterface(SYSTEM_ENTITY, IID_Timer);
	if (!cmpTimer)
	{
		this.DebugWarn("start-rejected", "requestedTarget=" + target + " reason=no-timer");
		return false;
	}

	this.active = true;
	this.phase = "starting";
	this.target = target;
	this.startTime = cmpTimer.GetTime();
	this.duration = Math.max(1, +data.duration || 5000);
	this.resourceType = data.resourceType || "metal";
	this.amount = Math.max(1, +data.amount || 1);
	this.escapeDistance = Math.max(0, +data.escapeDistance || 8);

	const cmpTargetOwnership = Engine.QueryInterface(target, IID_Ownership);
	this.stolenFrom = cmpTargetOwnership ? cmpTargetOwnership.GetOwner() : INVALID_PLAYER;
	this.entryPath = [];
	this.exitPath = [];
	this.pathIndex = 0;

	if (typeof IID_InfiltrationEntrance != "undefined")
	{
		const cmpInfiltrationEntrance = Engine.QueryInterface(target, IID_InfiltrationEntrance);
		if (cmpInfiltrationEntrance)
		{
			this.entryPath = cmpInfiltrationEntrance.GetEntryPath();
			this.exitPath = cmpInfiltrationEntrance.GetExitPath();
		}
	}

	const cmpUnitAI = Engine.QueryInterface(this.entity, IID_UnitAI);
	if (cmpUnitAI && typeof cmpUnitAI.Stop == "function")
		cmpUnitAI.Stop();

	this.DebugWarn("start", "duration=" + this.duration + " entryPoints=" + this.entryPath.length + " exitPoints=" + this.exitPath.length);

	if (this.entryPath.length)
		this.BeginEntryPath();
	else
		this.BeginHiddenInfiltration();

	return true;
};

Infiltrator.prototype.InfiltrationTick = function()
{
	if (!this.active)
		return;

	if (!this.IsTargetStanding())
	{
		this.LeaveBuilding();
		return;
	}

	this.RegenerateStatusBars();
};

Infiltrator.prototype.IsTargetStanding = function()
{
	const cmpPosition = Engine.QueryInterface(this.target, IID_Position);
	return !!cmpPosition && cmpPosition.IsInWorld();
};

Infiltrator.prototype.BeginHiddenInfiltration = function()
{
	const cmpTimer = Engine.QueryInterface(SYSTEM_ENTITY, IID_Timer);
	if (!cmpTimer)
		return;

	this.phase = "hidden";
	this.startTime = cmpTimer.GetTime();

	const cmpInfiltrationManager = typeof IID_InfiltrationManager == "undefined" ? null :
		Engine.QueryInterface(SYSTEM_ENTITY, IID_InfiltrationManager);
	if (cmpInfiltrationManager)
		cmpInfiltrationManager.Register(this.target, this.entity, this.startTime, this.duration);

	const cmpPosition = Engine.QueryInterface(this.entity, IID_Position);
	if (cmpPosition && cmpPosition.IsInWorld())
	{
		this.hiddenPosition = cmpPosition.GetPosition2D();
		this.SpawnHiddenVisionMarker(this.hiddenPosition);
		if (typeof cmpPosition.MoveOutOfWorld == "function")
			cmpPosition.MoveOutOfWorld();
	}

	this.DebugWarn("hidden-begin",
		"hiddenPos=" + (this.hiddenPosition ? this.hiddenPosition.x.toFixed(2) + "," + this.hiddenPosition.y.toFixed(2) : "none"));

	this.timer = cmpTimer.SetInterval(this.entity, IID_Infiltrator, "InfiltrationTick", 200, 200, null);
	this.finishTimer = cmpTimer.SetTimeout(this.entity, IID_Infiltrator, "FinishInfiltration", this.duration, null);
	this.RegenerateStatusBars();
};

Infiltrator.prototype.BeginEntryPath = function()
{
	this.phase = "approaching";

	const cmpUnitAI = Engine.QueryInterface(this.entity, IID_UnitAI);
	if (cmpUnitAI)
		cmpUnitAI.WalkToPointRange(this.entryPath[0].x, this.entryPath[0].y, 0, this.pathProximity, false, false);

	this.WaitForApproach();
};

Infiltrator.prototype.WaitForApproach = function()
{
	if (!this.active)
		return;

	const cmpPosition = Engine.QueryInterface(this.entity, IID_Position);
	if (!this.IsTargetStanding() || !cmpPosition || !cmpPosition.IsInWorld())
	{
		this.CompleteInfiltration();
		return;
	}

	const distance = cmpPosition.GetPosition2D().distanceTo(this.entryPath[0]);
	const cmpUnitAI = Engine.QueryInterface(this.entity, IID_UnitAI);
	const orders = cmpUnitAI ? cmpUnitAI.GetOrders() : [];
	const stopped = !orders.length && (!cmpUnitAI || !cmpUnitAI.IsWalking());
	// Any order but our own walk means the unit was sent elsewhere.
	if (orders.length && (orders[0].type != "Walk" ||
		orders[0].data.x != this.entryPath[0].x || orders[0].data.z != this.entryPath[0].y))
	{
		this.CompleteInfiltration();
		return;
	}
	// shortcut: a Stop order this close to the door still walks in.
	if (distance <= this.pathProximity || stopped && distance <= this.doorReach)
	{
		this.phase = "entering";
		this.BeginScriptedWalk(this.entryPath.slice(1), "BeginHiddenInfiltration");
		return;
	}

	// Blocked: give up.
	if (stopped)
	{
		this.CompleteInfiltration();
		return;
	}

	const cmpTimer = Engine.QueryInterface(SYSTEM_ENTITY, IID_Timer);
	if (cmpTimer)
		this.pathTimer = cmpTimer.SetTimeout(this.entity, IID_Infiltrator, "WaitForApproach", 100, null);
};

/**
 * Walk in a straight line through the footprint, ignoring obstructions.
 * The unit takes no orders until the walk ends, then this[then]() is called.
 */
Infiltrator.prototype.BeginScriptedWalk = function(points, then)
{
	this.pathThen = then;
	this.pathIndex = 0;
	this.scriptedPath = points;
	this.LockUnit();

	const cmpVisual = Engine.QueryInterface(this.entity, IID_Visual);
	if (cmpVisual)
		cmpVisual.SelectAnimation("walk", false, this.GetWalkSpeed());

	const cmpTimer = Engine.QueryInterface(SYSTEM_ENTITY, IID_Timer);
	if (cmpTimer)
		this.pathTimer = cmpTimer.SetInterval(this.entity, IID_Infiltrator, "ScriptedStep", 200, 200, null);
};

Infiltrator.prototype.GetWalkSpeed = function()
{
	const cmpUnitMotion = Engine.QueryInterface(this.entity, IID_UnitMotion);
	return cmpUnitMotion ? cmpUnitMotion.GetWalkSpeed() : 8;
};

Infiltrator.prototype.ScriptedStep = function()
{
	const cmpPosition = Engine.QueryInterface(this.entity, IID_Position);
	if (!this.active || !cmpPosition || !cmpPosition.IsInWorld())
		return;

	if (this.phase == "entering" && !this.IsTargetStanding())
	{
		this.CompleteInfiltration();
		return;
	}

	// Guarding or fleeing can still issue orders; they would fight the scripted walk.
	const cmpUnitAI = Engine.QueryInterface(this.entity, IID_UnitAI);
	if (cmpUnitAI && cmpUnitAI.GetOrders().length)
		cmpUnitAI.Stop();

	// UnitMotion and ability animations can reset to idle.
	const cmpVisual = Engine.QueryInterface(this.entity, IID_Visual);
	if (cmpVisual && cmpVisual.GetAnimationName() != "walk")
		cmpVisual.SelectAnimation("walk", false, this.GetWalkSpeed());

	let budget = this.GetWalkSpeed() * 0.2;
	let position = cmpPosition.GetPosition2D();
	let angle;
	while (this.pathIndex < this.scriptedPath.length && budget > 0)
	{
		const waypoint = this.scriptedPath[this.pathIndex];
		const distance = position.distanceTo(waypoint);
		if (distance > 0.001)
			angle = position.angleTo(waypoint);
		if (distance <= budget)
		{
			position = waypoint;
			++this.pathIndex;
		}
		else
			position = Vector2D.add(position, Vector2D.sub(waypoint, position).normalize().mult(budget));
		budget -= distance;
	}

	if (angle !== undefined)
		cmpPosition.MoveAndTurnTo(position.x, position.y, angle);

	if (this.pathIndex < this.scriptedPath.length)
		return;

	const then = this.pathThen;
	this.CancelPathTimer();
	this.UnlockUnit();
	this[then]();
};

Infiltrator.prototype.LockUnit = function()
{
	const cmpUnitAI = Engine.QueryInterface(this.entity, IID_UnitAI);
	const cmpIdentity = Engine.QueryInterface(this.entity, IID_Identity);
	this.restore = {
		"stance": cmpUnitAI ? cmpUnitAI.GetStanceName() : undefined,
		"controllable": cmpIdentity ? cmpIdentity.IsControllable() : true
	};
	if (cmpUnitAI)
	{
		cmpUnitAI.RemoveGuard();
		cmpUnitAI.Stop();
		cmpUnitAI.SwitchToStance("none");
	}
	if (cmpIdentity)
		cmpIdentity.SetControllable(false);

	const cmpObstruction = Engine.QueryInterface(this.entity, IID_Obstruction);
	if (cmpObstruction)
		cmpObstruction.SetActive(false);
};

Infiltrator.prototype.UnlockUnit = function()
{
	if (!this.restore)
		return;

	const cmpUnitAI = Engine.QueryInterface(this.entity, IID_UnitAI);
	if (cmpUnitAI && this.restore.stance)
		cmpUnitAI.SwitchToStance(this.restore.stance);
	const cmpIdentity = Engine.QueryInterface(this.entity, IID_Identity);
	if (cmpIdentity)
		cmpIdentity.SetControllable(this.restore.controllable);

	const cmpObstruction = Engine.QueryInterface(this.entity, IID_Obstruction);
	if (cmpObstruction)
		cmpObstruction.SetActive(true);

	const cmpVisual = Engine.QueryInterface(this.entity, IID_Visual);
	if (cmpVisual)
		cmpVisual.SelectAnimation("idle", false, 1);
	this.restore = undefined;
};

Infiltrator.prototype.FinishInfiltration = function()
{
	if (!this.active)
		return;

	this.DebugWarn("finish");

	const stolenAmount = this.IsTargetStanding() ? this.StealResources() : 0;
	const cmpResourceGatherer = Engine.QueryInterface(this.entity, IID_ResourceGatherer);
	if (cmpResourceGatherer && stolenAmount > 0)
	{
		cmpResourceGatherer.DropResources();
		cmpResourceGatherer.GiveResources([{
			"type": this.resourceType,
			"amount": stolenAmount
		}]);
	}

	this.LeaveBuilding();
};

// Come out where the unit vanished and walk away.
Infiltrator.prototype.LeaveBuilding = function()
{
	this.CancelTimers();
	this.phase = "exiting";
	this.DestroyHiddenVisionMarker();
	const cmpInfiltrationManager = typeof IID_InfiltrationManager == "undefined" ? null :
		Engine.QueryInterface(SYSTEM_ENTITY, IID_InfiltrationManager);
	if (cmpInfiltrationManager)
		cmpInfiltrationManager.Unregister(this.target, this.entity);

	const cmpPosition = Engine.QueryInterface(this.entity, IID_Position);
	const start = this.exitPath.length ? this.exitPath[0] : this.hiddenPosition;
	if (cmpPosition && start)
		cmpPosition.JumpTo(start.x, start.y);

	if (cmpPosition && this.exitPath.length > 1)
	{
		this.BeginScriptedWalk(this.exitPath.slice(1), "CompleteInfiltration");
		this.RegenerateStatusBars();
		return;
	}

	const cmpTargetPosition = Engine.QueryInterface(this.target, IID_Position);
	const cmpUnitAI = Engine.QueryInterface(this.entity, IID_UnitAI);
	if (cmpUnitAI && start && !this.exitPath.length && cmpTargetPosition && cmpTargetPosition.IsInWorld())
	{
		const targetPosition = cmpTargetPosition.GetPosition2D();
		let direction = Vector2D.sub(start, targetPosition);
		direction = direction.length() ? direction.normalize() : new Vector2D(1, 0);
		// Away from the building, starting where the unit is.
		const escape = Vector2D.add(start, direction.mult(this.escapeDistance));
		cmpUnitAI.WalkToPointRange(escape.x, escape.y, 0, 0, false, false);
	}
	this.CompleteInfiltration();
};

Infiltrator.prototype.CompleteInfiltration = function()
{
	this.DebugWarn("complete");
	this.CancelTimers();
	this.UnlockUnit();
	const target = this.target;
	this.active = false;
	this.phase = "idle";
	this.target = INVALID_ENTITY;
	this.hiddenPosition = undefined;
	this.DestroyHiddenVisionMarker();
	this.entryPath = [];
	this.exitPath = [];
	this.scriptedPath = [];
	this.pathIndex = 0;

	this.RegenerateStatusBars();
	// The target is cleared by now, redraw it too so its bar goes away.
	if (target != INVALID_ENTITY)
		this.RegenerateStatusBarsOn(target);
};

Infiltrator.prototype.StealResources = function()
{
	if (this.stolenFrom == INVALID_PLAYER ||
		typeof IID_PlayerManager == "undefined" ||
		typeof IID_Player == "undefined")
		return this.amount;

	const cmpPlayerManager = Engine.QueryInterface(SYSTEM_ENTITY, IID_PlayerManager);
	if (!cmpPlayerManager)
		return this.amount;

	const playerEntity = cmpPlayerManager.GetPlayerByID(this.stolenFrom);
	const cmpPlayer = Engine.QueryInterface(playerEntity, IID_Player);
	if (!cmpPlayer || typeof cmpPlayer.GetResourceCounts != "function")
		return this.amount;

	const resourceCounts = cmpPlayer.GetResourceCounts();
	const available = Math.max(0, +(resourceCounts?.[this.resourceType] ?? 0));
	const stolenAmount = Math.min(this.amount, available);
	resourceCounts[this.resourceType] = available - stolenAmount;
	return stolenAmount;
};

Infiltrator.prototype.CancelTimers = function()
{
	const cmpTimer = Engine.QueryInterface(SYSTEM_ENTITY, IID_Timer);
	if (!cmpTimer)
		return;

	if (this.timer)
	{
		cmpTimer.CancelTimer(this.timer);
		this.timer = undefined;
	}

	if (this.finishTimer)
	{
		cmpTimer.CancelTimer(this.finishTimer);
		this.finishTimer = undefined;
	}

	this.CancelPathTimer();
};

Infiltrator.prototype.CancelPathTimer = function()
{
	const cmpTimer = Engine.QueryInterface(SYSTEM_ENTITY, IID_Timer);
	if (cmpTimer && this.pathTimer)
		cmpTimer.CancelTimer(this.pathTimer);
	this.pathTimer = undefined;
};

Infiltrator.prototype.RegenerateStatusBars = function()
{
	this.RegenerateStatusBarsOn(this.entity);
	if (this.target != INVALID_ENTITY)
		this.RegenerateStatusBarsOn(this.target);
};

Infiltrator.prototype.RegenerateStatusBarsOn = function(entity)
{
	if (typeof IID_StatusBars == "undefined")
		return;

	const cmpStatusBars = Engine.QueryInterface(entity, IID_StatusBars);
	if (cmpStatusBars && typeof cmpStatusBars.RegenerateSprites == "function")
		cmpStatusBars.RegenerateSprites();
};

Infiltrator.prototype.OnOwnershipChanged = function(msg)
{
	if (msg.to == INVALID_PLAYER || this.phase != "approaching" && this.phase != "entering")
		return;

	// UnitAI picks the stance for the new owner.
	if (this.restore)
		this.restore.stance = undefined;
	this.CompleteInfiltration();
};

Infiltrator.prototype.OnDestroy = function()
{
	const cmpInfiltrationManager = typeof IID_InfiltrationManager == "undefined" ? null :
		Engine.QueryInterface(SYSTEM_ENTITY, IID_InfiltrationManager);
	if (cmpInfiltrationManager && this.active)
		cmpInfiltrationManager.Unregister(this.target, this.entity);
	this.CancelTimers();
	this.DestroyHiddenVisionMarker();
};

Infiltrator.prototype.SpawnHiddenVisionMarker = function(position)
{
	this.DestroyHiddenVisionMarker();

	if (!position || typeof Engine.AddEntity != "function")
		return;

	const marker = Engine.AddEntity("special/unit_abilities/infiltrator_revealer");
	if (marker === undefined || marker == INVALID_ENTITY)
		return;

	const cmpOwnership = Engine.QueryInterface(this.entity, IID_Ownership);
	const cmpMarkerOwnership = Engine.QueryInterface(marker, IID_Ownership);
	if (cmpOwnership && cmpMarkerOwnership)
		cmpMarkerOwnership.SetOwner(cmpOwnership.GetOwner());

	const cmpVision = Engine.QueryInterface(this.entity, IID_Vision);
	const cmpModifiersManager = Engine.QueryInterface(SYSTEM_ENTITY, IID_ModifiersManager);
	if (cmpVision && cmpModifiersManager)
		cmpModifiersManager.AddModifiers("infiltrator_vision",
			{ "Vision/Range": [{ "replace": cmpVision.GetRange() }] }, marker);

	const cmpMarkerPosition = Engine.QueryInterface(marker, IID_Position);
	if (cmpMarkerPosition && typeof cmpMarkerPosition.JumpTo == "function")
		cmpMarkerPosition.JumpTo(position.x, position.y);

	this.hiddenVisionMarker = marker;
};

Infiltrator.prototype.DestroyHiddenVisionMarker = function()
{
	if (this.hiddenVisionMarker == INVALID_ENTITY)
		return;

	if (typeof Engine.DestroyEntity == "function")
		Engine.DestroyEntity(this.hiddenVisionMarker);

	this.hiddenVisionMarker = INVALID_ENTITY;
};

Engine.RegisterComponentType(IID_Infiltrator, "Infiltrator", Infiltrator);
