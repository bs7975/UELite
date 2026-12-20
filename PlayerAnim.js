import * as THREE from 'three';
import { AnimationInstance } from './engine.js';

export class PlayerAnimationInstance extends AnimationInstance {
    constructor(player, model, clips) {
        super(player, model, clips);
        this.player = player;
        this.wasGrounded = player.movementComponent.grounded;
        this.landing = false;
        this.speed = 0;
        this.isInAir = false;
        this.isSprinting = false;
        this.stateActions = {
            idle: this.findAction('Idle_Loop'),
            walk: this.findAction('Walk_Loop', 'Jog_Fwd_Loop'),
            run: this.findAction('Sprint_Loop', 'Jog_Fwd_Loop', 'Walk_Loop'),
            jumpStart: this.findAction('Jump_Start'),
            jump: this.findAction('Jump_Loop'),
            jumpLand: this.findAction('Jump_Land'),
            attack: this.findAction('Sword_Attack', 'Sword_Regular_A', 'Sword_Regular_B'),
            interaction: this.findAction('Interact')
        };
        if (!this.stateActions.idle || !this.stateActions.walk) {
            throw new Error('UAL1 is missing the idle or walking animation required by Player.');
        }
        this.attackAction = this.stateActions.attack;
        if (!this.attackAction) {
            throw new Error('UAL1 is missing a sword attack animation required by Player.');
        }
        this.interactionAction = this.stateActions.interaction;
        if (!this.interactionAction) {
            throw new Error('UAL1 is missing the Interact animation required by Player.');
        }

        this.locomotionActions = [...new Set([
            this.stateActions.idle,
            this.stateActions.walk,
            this.stateActions.run
        ].filter(Boolean))];
        this.transitionTo('idle');
    }

    getLocomotionMode() {
        if (this.speed < 0.15) return 'idle';
        return this.isSprinting ? 'run' : 'walk';
    }

    updateAnimationProperties() {
        const movement = this.player.movementComponent;
        this.speed = movement.horizontalSpeed;
        this.isInAir = !movement.grounded;
        this.isSprinting = movement.sprinting;
    }

    updateLocomotionBlend() {
        const movement = this.player.movementComponent;
        const walkSpeed = Math.max(0.01, movement.walkSpeed);
        const runSpeed = Math.max(walkSpeed + 0.01, movement.runSpeed);
        const movingWeight = THREE.MathUtils.clamp(this.speed / walkSpeed, 0, 1);
        const runWeight = this.isSprinting
            ? movingWeight * THREE.MathUtils.clamp(
                (this.speed - walkSpeed) / (runSpeed - walkSpeed),
                0,
                1
            )
            : 0;
        const weights = new Map();
        const addWeight = (action, weight) => {
            if (action) weights.set(action, (weights.get(action) || 0) + weight);
        };
        addWeight(this.stateActions.idle, 1 - movingWeight);
        addWeight(this.stateActions.walk, movingWeight - runWeight);
        addWeight(this.stateActions.run, runWeight);

        for (const action of this.locomotionActions) {
            if (!action.isRunning()) {
                action.reset();
                action.setLoop(THREE.LoopRepeat, Infinity);
                action.clampWhenFinished = false;
                action.setEffectiveTimeScale(1);
                action.play();
            }
            action.stopFading();
            action.setEffectiveWeight(weights.get(action) || 0);
        }
    }

    transitionTo(state) {
        const nextAction = this.stateActions[state]
            || this.stateActions.idle
            || this.stateActions.walk;
        if (!nextAction) {
            this.currentState = 'Unavailable';
            return;
        }

        if (state === 'idle' || state === 'walk' || state === 'run') {
            this.currentMode = state;
            if (this.activeAction) {
                this.activeAction.fadeOut(0.12);
                this.activeAction = null;
            }
            this.currentState = nextAction.getClip().name;
            this.updateLocomotionBlend();
            return;
        }

        for (const action of this.locomotionActions) action.fadeOut(0.12);
        this.currentMode = state;
        const isOneShot = state === 'jumpStart' || state === 'jumpLand';
        if (nextAction === this.activeAction) {
            this.currentState = nextAction.getClip().name;
            return;
        }
        this.playAction(nextAction, {
            loop: isOneShot ? THREE.LoopOnce : THREE.LoopRepeat,
            repetitions: isOneShot ? 1 : Infinity,
            clampWhenFinished: isOneShot,
            fadeDuration: 0.2
        });
    }

    playAttack() {
        return this.playOneShot(this.attackAction, 'attack');
    }

    playInteraction() {
        return this.playOneShot(this.interactionAction, 'interaction');
    }

    playOneShot(action, mode) {
        if (!action || this.player.actionStateComponent?.currentAction !== mode) return false;
        for (const locomotionAction of this.locomotionActions) {
            locomotionAction.fadeOut(0.08);
        }
        this.currentMode = mode;
        return this.playAction(action, {
            loop: THREE.LoopOnce,
            repetitions: 1,
            clampWhenFinished: true,
            fadeDuration: 0.08
        });
    }

    onAnimationFinished(event) {
        if (event.action !== this.activeAction) return;
        if (this.currentMode === 'jumpStart' && !this.player.movementComponent.grounded) {
            this.transitionTo(this.stateActions.jump ? 'jump' : 'idle');
        } else if (this.currentMode === 'jumpLand' && this.player.movementComponent.grounded) {
            this.landing = false;
            this.transitionTo(this.getLocomotionMode());
        } else if (this.currentMode === 'attack' || this.currentMode === 'interaction') {
            this.player.actionStateComponent.finish(this.currentMode);
            this.transitionTo(this.getLocomotionMode());
        }
    }

    tick(deltaTime) {
        this.updateAnimationProperties();
        if (this.currentMode === 'attack' || this.currentMode === 'interaction') {
            super.tick(deltaTime);
            return;
        }

        if (this.isInAir) {
            if (this.wasGrounded) {
                this.wasGrounded = false;
                this.landing = false;
                this.transitionTo(this.stateActions.jumpStart ? 'jumpStart' : 'jump');
            } else if (this.currentMode !== 'jumpStart' && this.currentMode !== 'jump') {
                this.transitionTo(this.stateActions.jump ? 'jump' : 'idle');
            }
        } else {
            if (!this.wasGrounded) {
                this.wasGrounded = true;
                this.landing = Boolean(this.stateActions.jumpLand);
                if (this.landing) this.transitionTo('jumpLand');
            }
            if (this.landing && !this.activeAction?.isRunning()) {
                this.landing = false;
                this.transitionTo(this.getLocomotionMode());
            } else if (!this.landing) {
                const locomotionMode = this.getLocomotionMode();
                if (locomotionMode !== this.currentMode) this.transitionTo(locomotionMode);
            }
        }
        if (!this.isInAir && !this.landing
            && (this.currentMode === 'idle' || this.currentMode === 'walk' || this.currentMode === 'run')) {
            this.updateLocomotionBlend();
        }
        super.tick(deltaTime);
    }
}
