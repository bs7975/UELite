import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import {
    ActorComponent,
    Character,
    SpringArmComponent
} from './engine.js';
import { PlayerAnimationInstance } from './PlayerAnim.js';
import { GameEvents } from './game-events.js';

export class DamageableComponent extends ActorComponent {
    constructor(maxHealth = 100) {
        super();
        this.maxHealth = maxHealth;
        this.health = maxHealth;
        this.isDestroyed = false;
    }

    takeDamage(amount, instigator) {
        if (this.isDestroyed || !Number.isFinite(amount) || amount <= 0) return false;
        const previousHealth = this.health;
        this.health = Math.max(0, this.health - amount);
        this.owner?.world?.events.emit(GameEvents.HEALTH_CHANGED, {
            actor: this.owner,
            previousHealth,
            health: this.health,
            maxHealth: this.maxHealth,
            instigator
        });
        if (this.health === 0) {
            this.isDestroyed = true;
            this.owner?.world?.events.emit(GameEvents.ACTOR_DEFEATED, {
                actor: this.owner,
                instigator
            });
        }
        return true;
    }
}

export class HurtboxComponent extends ActorComponent {
    constructor({ radius = 0.55, offset = new THREE.Vector3(0, 0.95, 0) } = {}) {
        super();
        this.radius = radius;
        this.offset = offset.clone();
        this.worldSphere = new THREE.Sphere(new THREE.Vector3(), radius);
        this.worldOffset = new THREE.Vector3();
        this.worldScale = new THREE.Vector3();
        this.worldRotation = new THREE.Quaternion();
    }

    getWorldSphere() {
        this.owner.updateWorldMatrix(true, false);
        this.owner.getWorldPosition(this.worldSphere.center);
        this.owner.getWorldScale(this.worldScale);
        this.owner.getWorldQuaternion(this.worldRotation);
        this.worldOffset.copy(this.offset).multiply(this.worldScale).applyQuaternion(this.worldRotation);
        this.worldSphere.center.add(this.worldOffset);
        this.worldSphere.radius = this.radius * Math.max(
            this.worldScale.x,
            this.worldScale.y,
            this.worldScale.z
        );
        return this.worldSphere;
    }
}

export class ActionStateComponent extends ActorComponent {
    constructor() {
        super();
        this.currentAction = 'none';
    }

    tryStart(action) {
        if (this.currentAction !== 'none') return false;
        this.currentAction = action;
        this.owner?.world?.events.emit(GameEvents.ACTION_STARTED, {
            actor: this.owner,
            action
        });
        return true;
    }

    finish(action) {
        if (this.currentAction !== action) return false;
        this.currentAction = 'none';
        this.owner?.world?.events.emit(GameEvents.ACTION_ENDED, {
            actor: this.owner,
            action
        });
        return true;
    }

    endPlay() {
        if (this.currentAction !== 'none') this.finish(this.currentAction);
    }
}

export class InteractableComponent extends ActorComponent {
    constructor(prompt, onInteract = () => {}) {
        super();
        this.prompt = prompt;
        this.onInteract = onInteract;
        this.isEnabled = true;
    }

    interact(interactor) {
        if (!this.isEnabled) return null;
        const result = this.onInteract(interactor, this);
        this.owner?.world?.events.emit(GameEvents.INTERACTION_COMPLETED, {
            actor: this.owner,
            interactable: this,
            interactor,
            result
        });
        return result;
    }
}

export class WeaponComponent extends ActorComponent {
    constructor(inputSystem, world, config = {}) {
        super();
        this.inputSystem = inputSystem;
        this.world = world;
        this.damage = config.damage ?? 25;
        this.minimumAttackDuration = config.minimumAttackDuration ?? 0.42;
        this.attackDuration = this.minimumAttackDuration;
        this.cooldownDuration = config.cooldownDuration ?? 0.55;
        this.attackRemaining = 0;
        this.hitDelayRemaining = 0;
        this.hitWindowRemaining = 0;
        this.cooldownRemaining = 0;
        this.attackCount = 0;
        this.hitTargets = new Set();
        this.weaponRoot = new THREE.Group();
        this.weaponModel = null;
        this.isReady = false;
        this.socket = null;
        this.boundModel = null;
        this.weaponAxis = new THREE.Vector3(0, 1, 0);
        this.weaponLocalBase = new THREE.Vector3();
        this.weaponLocalTip = new THREE.Vector3();
        this.weaponBase = new THREE.Vector3();
        this.weaponTip = new THREE.Vector3();
        this.weaponScale = new THREE.Vector3();
        this.closestPoint = new THREE.Vector3();
        this.hitSegment = new THREE.Line3();
        this.weaponHitRadius = 0.08;
        this.worldHitRadius = this.weaponHitRadius;
        this.actorRotation = new THREE.Quaternion();
        this.socketRotation = new THREE.Quaternion();
        this.localForward = new THREE.Vector3();
    }

    onAttach(owner) {
        this.socket = owner.meshComponent.createSocket(
            'RightHandWeaponSocket',
            (node) => {
                const name = node.name.toLowerCase().replace(/[^a-z0-9]/g, '');
                return name.endsWith('handr') || name.endsWith('righthand');
            },
            {
                position: new THREE.Vector3(-0.02, 0.08, 0.02),
                rotation: new THREE.Euler(0, 0, 0)
            }
        );
        this.socket.add(this.weaponRoot);
    }

    endPlay() {
        this.socket.removeFromParent();
        const geometries = new Set();
        const materials = new Set();
        this.weaponRoot.traverse((node) => {
            if (node.geometry) geometries.add(node.geometry);
            for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
                if (material) materials.add(material);
            }
        });
        for (const geometry of geometries) geometry.dispose();
        for (const material of materials) {
            for (const value of Object.values(material)) {
                if (value?.isTexture) value.dispose();
            }
            material.dispose();
        }
    }

    async loadWeaponModel(url) {
        const model = await new FBXLoader().loadAsync(url);
        model.updateMatrixWorld(true);
        const bounds = new THREE.Box3().setFromObject(model, true);
        const size = bounds.getSize(new THREE.Vector3());
        const modelLength = Math.max(size.x, size.y, size.z);
        if (!Number.isFinite(modelLength) || modelLength < 0.001) {
            throw new Error('The weapon model has no measurable dimensions.');
        }

        model.scale.setScalar(1.1 / modelLength);
        model.updateMatrixWorld(true);
        const weaponBounds = new THREE.Box3().setFromObject(model, true);
        const weaponSize = weaponBounds.getSize(new THREE.Vector3());
        const axis = weaponSize.x >= weaponSize.y && weaponSize.x >= weaponSize.z
            ? 'x'
            : weaponSize.y >= weaponSize.z ? 'y' : 'z';
        this.weaponAxis.set(
            axis === 'x' ? 1 : 0,
            axis === 'y' ? 1 : 0,
            axis === 'z' ? 1 : 0
        );
        const center = weaponBounds.getCenter(new THREE.Vector3());
        this.weaponLocalBase.copy(center);
        this.weaponLocalTip.copy(center);
        this.weaponLocalBase[axis] = weaponBounds.min[axis];
        this.weaponLocalTip[axis] = weaponBounds.max[axis];
        const crossSection = axis === 'x'
            ? Math.max(weaponSize.y, weaponSize.z)
            : axis === 'y' ? Math.max(weaponSize.x, weaponSize.z) : Math.max(weaponSize.x, weaponSize.y);
        this.weaponHitRadius = Math.max(0.04, crossSection * 0.5);
        model.traverse((node) => {
            if (node.isMesh) {
                node.castShadow = true;
                node.receiveShadow = true;
            }
        });
        this.weaponRoot.add(model);
        this.weaponModel = model;
        this.isReady = true;
    }

    attack() {
        if (this.cooldownRemaining > 0 || !this.isReady || !this.socket?.visible) return;
        const actionState = this.owner.actionStateComponent;
        if (!actionState?.tryStart('attack')) return;
        const animationInstance = this.owner.animationInstance;
        if (!animationInstance?.playAttack()) {
            actionState.finish('attack');
            return;
        }
        const animationDuration = animationInstance.attackAction.getClip().duration;
        this.attackDuration = Math.max(this.minimumAttackDuration, animationDuration);
        this.attackRemaining = this.attackDuration;
        this.hitDelayRemaining = Math.min(0.22, this.attackDuration * 0.28);
        this.hitWindowRemaining = Math.min(0.2, this.attackDuration * 0.25);
        this.hitTargets.clear();
        this.cooldownRemaining = Math.max(this.cooldownDuration, this.attackDuration * 0.65);
        this.attackCount += 1;
    }

    applyHit() {
        if (!this.weaponModel || !this.socket?.visible) return;
        this.weaponRoot.updateWorldMatrix(true, false);
        this.weaponBase.copy(this.weaponLocalBase).applyMatrix4(this.weaponRoot.matrixWorld);
        this.weaponTip.copy(this.weaponLocalTip).applyMatrix4(this.weaponRoot.matrixWorld);
        this.hitSegment.set(this.weaponBase, this.weaponTip);
        this.weaponRoot.getWorldScale(this.weaponScale);
        this.worldHitRadius = this.weaponHitRadius * Math.max(
            this.weaponScale.x,
            this.weaponScale.y,
            this.weaponScale.z
        );

        for (const actor of this.world.actors) {
            if (actor === this.owner || !actor.visible) continue;
            const damageable = actor.components.find((component) => component instanceof DamageableComponent);
            const hurtbox = actor.components.find((component) => component instanceof HurtboxComponent);
            if (
                !damageable ||
                damageable.isDestroyed ||
                !hurtbox ||
                this.hitTargets.has(actor)
            ) {
                continue;
            }

            const hurtSphere = hurtbox.getWorldSphere();
            this.hitSegment.closestPointToPoint(hurtSphere.center, true, this.closestPoint);
            const combinedRadius = this.worldHitRadius + hurtSphere.radius;
            if (this.closestPoint.distanceToSquared(hurtSphere.center) > combinedRadius ** 2) continue;
            if (damageable.takeDamage(this.damage, this.owner)) this.hitTargets.add(actor);
        }
    }

    tick(deltaTime) {
        this.cooldownRemaining = Math.max(0, this.cooldownRemaining - deltaTime);
        if (this.inputSystem.consumeActionPressed('Attack')) this.attack();

        if (this.attackRemaining > 0) {
            this.attackRemaining = Math.max(0, this.attackRemaining - deltaTime);
            if (this.hitDelayRemaining > 0) {
                this.hitDelayRemaining = Math.max(0, this.hitDelayRemaining - deltaTime);
            } else if (this.hitWindowRemaining > 0) {
                this.hitWindowRemaining = Math.max(0, this.hitWindowRemaining - deltaTime);
                this.applyHit();
            }
        }
        this.updateGripTransform();
    }

    updateGripTransform() {
        const model = this.owner.meshComponent.loadedModel;
        if (!model || !this.socket.visible || this.boundModel === model) return;
        this.boundModel = model;
        this.owner.getWorldQuaternion(this.actorRotation);
        this.socket.getWorldQuaternion(this.socketRotation);
        this.localForward
            .set(0, 0, -1)
            .applyQuaternion(this.actorRotation)
            .applyQuaternion(this.socketRotation.invert())
            .normalize();
        this.weaponRoot.quaternion.setFromUnitVectors(this.weaponAxis, this.localForward);
    }
}

export class InteractionComponent extends ActorComponent {
    constructor(inputSystem, world, camera) {
        super();
        this.inputSystem = inputSystem;
        this.world = world;
        this.camera = camera;
        this.range = 3.2;
        this.currentTarget = null;
        this.ownerPosition = new THREE.Vector3();
        this.rayOrigin = new THREE.Vector3();
        this.rayDirection = new THREE.Vector3();
    }

    findTarget() {
        this.camera.updateMatrixWorld(true);
        this.owner.getWorldPosition(this.ownerPosition);
        this.camera.getWorldPosition(this.rayOrigin);
        this.camera.getWorldDirection(this.rayDirection);
        const traceDistance = this.range + this.rayOrigin.distanceTo(this.ownerPosition);
        const hit = this.world.lineTrace(
            this.rayOrigin,
            this.rayDirection,
            traceDistance,
            this.owner
        );
        if (!hit?.actor || hit.point.distanceTo(this.ownerPosition) > this.range) return null;

        const interactable = hit.actor.components.find(
            (component) => component instanceof InteractableComponent
        );
        return interactable?.isEnabled ? interactable : null;
    }

    tick(deltaTime) {
        const target = this.findTarget();
        if (target !== this.currentTarget) {
            this.currentTarget = target;
            this.owner.world?.events.emit(GameEvents.INTERACTION_TARGET_CHANGED, {
                actor: target?.owner ?? null,
                interactable: target
            });
        }
        if (this.inputSystem.consumeActionPressed('Interact')) {
            const currentTarget = this.currentTarget;
            if (!currentTarget?.isEnabled) return;
            const actionState = this.owner.actionStateComponent;
            if (!actionState?.tryStart('interaction')) return;
            const animationInstance = this.owner.animationInstance;
            if (animationInstance && !animationInstance.playInteraction()) {
                actionState.finish('interaction');
                return;
            }
            currentTarget.interact(this.owner);
            if (!animationInstance) actionState.finish('interaction');
        }
    }
}

export class Player extends Character {
    constructor(collisionWorld, inputSystem, camera, world, config = {}) {
        super(collisionWorld);
        this.movementComponent.orientRotationToMovement = true;
        const movementConfig = config.movement ?? {};
        this.movementComponent.walkSpeed = movementConfig.walkSpeed ?? this.movementComponent.walkSpeed;
        this.movementComponent.runSpeed = movementConfig.runSpeed ?? this.movementComponent.runSpeed;
        this.movementComponent.rotationRate = THREE.MathUtils.degToRad(
            movementConfig.rotationRate ?? 500
        );
        this.springArmComponent = this.addComponent(new SpringArmComponent(camera, collisionWorld));
        this.springArmComponent.usePawnControlRotation = true;
        this.actionStateComponent = this.addComponent(new ActionStateComponent());
        this.weaponComponent = this.addComponent(new WeaponComponent(inputSystem, world, config.weapon));
        this.interactionComponent = this.addComponent(new InteractionComponent(inputSystem, world, camera));
    }

    loadAnimationSet(url) {
        return this.meshComponent.loadModel(
            url,
            (model, clips) => new PlayerAnimationInstance(this, model, clips)
        );
    }
}

