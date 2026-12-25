// Infiltration as a UnitAI order, so that any other order or an ownership
// change leaves the states and cleans up.
{
	const INTERVAL = 200;
	const infiltrator = unitAI => Engine.QueryInterface(unitAI.entity, IID_Infiltrator);

	UnitAI.prototype.UnitFsmSpec["Order.Infiltrate"] = function()
	{
		// Not infiltrating: the order is left over from an interrupted or renamed unit.
		if (!this.AbleToMove() || !infiltrator(this).IsInfiltrating())
		{
			infiltrator(this).End();
			return this.FinishOrder();
		}

		this.SetNextState(infiltrator(this).GetDoor() ?
			"INDIVIDUAL.INFILTRATE.APPROACHING" : "INDIVIDUAL.INFILTRATE.HIDDEN");
		// Accepted: UnitAI.js keeps ACCEPT_ORDER to itself.
		return true;
	};

	UnitAI.prototype.UnitFsmSpec.INDIVIDUAL.INFILTRATE = {
		"Attacked": function() {},
		"GuardedAttacked": function() {},
		"OrderTargetRenamed": function() {},
		// Sent again after a front order that finished at once, such as Cheer.
		"Order.Infiltrate": function() { return true; },

		"leave": function() {
			infiltrator(this).End();
		},

		"APPROACHING": {
			"enter": function() {
				const cmpInfiltrator = infiltrator(this);
				const door = cmpInfiltrator.GetDoor();
				if (!cmpInfiltrator.IsTargetStanding() ||
					!this.MoveToPointRange(door.x, door.y, 0, cmpInfiltrator.pathProximity))
				{
					this.FinishOrder();
					return true;
				}
				this.SelectAnimation("move");
				return false;
			},

			"leave": function() {
				this.StopMoving();
			},

			"MovementUpdate": function(msg) {
				const cmpInfiltrator = infiltrator(this);
				if (!cmpInfiltrator.IsTargetStanding())
					this.FinishOrder();
				else if (!msg.likelySuccess && !msg.likelyFailure)
					return;
				else if (cmpInfiltrator.GetDistanceToDoor() <= cmpInfiltrator.doorReach)
					this.SetNextState("ENTERING");
				else if (msg.likelyFailure)
					this.FinishOrder();
			},
		},

		"ENTERING": {
			"enter": function() {
				const cmpInfiltrator = infiltrator(this);
				cmpInfiltrator.Lock(cmpInfiltrator.GetDoor());
				cmpInfiltrator.StartWalk(cmpInfiltrator.entryPath.slice(1));
				this.StartTimer(INTERVAL, INTERVAL);
				return false;
			},

			"leave": function() {
				this.StopTimer();
			},

			"Timer": function() {
				const cmpInfiltrator = infiltrator(this);
				if (!cmpInfiltrator.IsTargetStanding())
					this.FinishOrder();
				else if (cmpInfiltrator.WalkStep(INTERVAL))
					this.SetNextState("HIDDEN");
			},
		},

		"HIDDEN": {
			"enter": function() {
				const cmpInfiltrator = infiltrator(this);
				cmpInfiltrator.Lock(cmpInfiltrator.GetWayOut());
				cmpInfiltrator.Hide();
				this.StartTimer(INTERVAL, INTERVAL);
				return false;
			},

			"leave": function() {
				this.StopTimer();
				infiltrator(this).Reappear();
			},

			"Timer": function() {
				const cmpInfiltrator = infiltrator(this);
				if (!cmpInfiltrator.IsDone())
				{
					cmpInfiltrator.RegenerateStatusBarsOn(cmpInfiltrator.target);
					return;
				}
				cmpInfiltrator.GiveLoot();
				this.SetNextState("EXITING");
			},
		},

		"EXITING": {
			"enter": function() {
				const cmpInfiltrator = infiltrator(this);
				if (cmpInfiltrator.exitPath.length > 1)
				{
					cmpInfiltrator.StartWalk(cmpInfiltrator.exitPath.slice(1));
					this.StartTimer(INTERVAL, INTERVAL);
					return false;
				}

				const escape = !cmpInfiltrator.exitPath.length && cmpInfiltrator.GetEscapePoint();
				if (escape)
					this.PushOrder("Walk", { "x": escape.x, "z": escape.y, "min": 0, "max": 0, "force": true });
				this.FinishOrder();
				return true;
			},

			"leave": function() {
				this.StopTimer();
			},

			"Timer": function() {
				if (infiltrator(this).WalkStep(INTERVAL))
					this.FinishOrder();
			},
		},
	};

	UnitAI.prototype.UnitFsm = new FSM(UnitAI.prototype.UnitFsmSpec);
}
