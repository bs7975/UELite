import * as THREE from 'three';
import { AnimationInstance } from './engine.js';

export class EnemyAnimationInstance extends AnimationInstance {
    constructor(owner, model, clips) {
        super(owner, model, clips);
        this.idleAction = this.findAction('Zombie_Idle_Loop', 'Idle_Loop');
        this.hitAction = this.findAction('Hit_Knockback', 'Hit_Chest', 'Hit_Head');
        if (!this.idleAction || !this.hitAction) {
            throw new Error('Training enemy rig requires an idle and hit-reaction animation.');
        }
        this.defeatAfterHit = false;
        this.playAction(this.idleAction, {
            fadeDuration: 0,
            loop: THREE.LoopRepeat,
            repetitions: Infinity
        });
    }

    playHit(defeatAfterHit = false) {
        this.defeatAfterHit = this.defeatAfterHit || defeatAfterHit;
        this.playAction(this.hitAction, {
            loop: THREE.LoopOnce,
            repetitions: 1,
            clampWhenFinished: true,
            fadeDuration: 0.08
        });
    }

    onAnimationFinished(event) {
        if (event.action !== this.hitAction) return;
        if (this.defeatAfterHit) {
            this.owner.visible = false;
            return;
        }
        this.playAction(this.idleAction, {
            fadeDuration: 0.12,
            loop: THREE.LoopRepeat,
            repetitions: Infinity
        });
    }
}
