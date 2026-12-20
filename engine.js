import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export class ActorComponent {
    constructor() {
        this.owner = null;
    }

    beginPlay() {}

    endPlay() {}

    onAttach() {}

    tick() {}
}

export class EventBus {
    constructor() {
        this.listeners = new Map();
    }

    on(eventName, listener) {
        if (typeof listener !== 'function') {
            throw new TypeError('Event listener must be a function.');
        }

        let listeners = this.listeners.get(eventName);
        if (!listeners) {
            listeners = new Set();
            this.listeners.set(eventName, listeners);
        }
        const subscription = { listener };
        listeners.add(subscription);
        return () => {
            listeners.delete(subscription);
            if (listeners.size === 0) this.listeners.delete(eventName);
        };
    }

    emit(eventName, payload) {
        const listeners = this.listeners.get(eventName);
        if (!listeners) return;
        for (const { listener } of [...listeners]) listener(payload);
    }

    clear() {
        this.listeners.clear();
    }
}

export class Actor extends THREE.Group {
    constructor() {
        super();
        this.components = [];
        this.velocity = new THREE.Vector3();
        this.world = null;
        this.isPlaying = false;
    }

    addComponent(component) {
        component.owner = this;
        this.components.push(component);
        component.onAttach(this);
        if (this.isPlaying) component.beginPlay();
        return component;
    }

    beginPlay() {
        if (this.isPlaying) return;
        this.isPlaying = true;
        for (const component of this.components) {
            component.beginPlay();
        }
    }

    endPlay() {
        if (!this.isPlaying) return;
        for (const component of [...this.components].reverse()) {
            component.endPlay();
        }
        this.isPlaying = false;
    }

    tick(deltaTime) {
        if (!this.isPlaying) return;
        for (const component of this.components) {
            component.tick(deltaTime);
        }
    }
}

export class Pawn extends Actor {
    constructor() {
        super();
        this.controller = null;
    }
}

export class Controller {
    constructor() {
        this.pawn = null;
        this.controlRotation = { yaw: 0, pitch: 0 };
    }

    getControlRotation() {
        return this.controlRotation;
    }

    setControlRotation(yaw, pitch = this.controlRotation.pitch) {
        this.controlRotation.yaw = yaw;
        this.controlRotation.pitch = pitch;
    }

    addYawInput(value) {
        this.controlRotation.yaw += value;
    }

    addPitchInput(value) {
        this.controlRotation.pitch += value;
    }

    possess(pawn) {
        if (this.pawn === pawn) return;
        if (this.pawn?.controller === this) this.pawn.controller = null;
        this.pawn = null;
        if (pawn?.controller && pawn.controller !== this) pawn.controller.possess(null);
        this.pawn = pawn;
        if (pawn) pawn.controller = this;
    }

    tick() {}

    dispose() {
        this.possess(null);
    }
}

export class GameWorld {
    constructor(scene) {
        this.scene = scene;
        this.actors = new Set();
        this.controllers = new Set();
        this.events = new EventBus();
        this.traceRaycaster = new THREE.Raycaster();
        this.traceHits = [];
    }

    addActor(actor) {
        if (this.actors.has(actor)) return actor;
        if (actor.world && actor.world !== this) {
            throw new Error('Actor already belongs to another GameWorld.');
        }
        this.actors.add(actor);
        actor.world = this;
        this.scene.add(actor);
        actor.beginPlay();
        return actor;
    }

    removeActor(actor) {
        if (!this.actors.delete(actor)) return;
        actor.controller?.possess(null);
        actor.endPlay();
        this.scene.remove(actor);
        actor.world = null;
    }

    addController(controller) {
        this.controllers.add(controller);
        return controller;
    }

    removeController(controller) {
        if (!this.controllers.delete(controller)) return;
        controller.dispose?.();
    }

    lineTrace(start, direction, maxDistance, ignoredActor = null) {
        this.scene.updateMatrixWorld(true);
        this.traceRaycaster.set(start, direction);
        this.traceRaycaster.near = 0;
        this.traceRaycaster.far = maxDistance;
        this.traceHits.length = 0;
        this.traceRaycaster.intersectObjects(this.scene.children, true, this.traceHits);

        for (const hit of this.traceHits) {
            if (!hit.object.isMesh) continue;
            let visible = true;
            let actor = null;
            for (let object = hit.object; object && object !== this.scene; object = object.parent) {
                if (!object.visible) visible = false;
                if (!actor && this.actors.has(object)) actor = object;
            }
            if (!visible || actor === ignoredActor) continue;
            return { actor, object: hit.object, point: hit.point, distance: hit.distance };
        }
        return null;
    }

    tick(deltaTime) {
        for (const controller of [...this.controllers]) {
            if (!this.controllers.has(controller)) continue;
            controller.tick(deltaTime);
        }
        for (const actor of [...this.actors]) {
            if (!this.actors.has(actor)) continue;
            actor.tick(deltaTime);
        }
    }

    dispose() {
        for (const controller of [...this.controllers]) {
            this.removeController(controller);
        }
        for (const actor of [...this.actors]) {
            this.removeActor(actor);
        }
        this.events.clear();
    }
}

export class GameEngine {
    constructor(world, renderer, camera, inputSystem, onUpdate = () => {}) {
        this.world = world;
        this.renderer = renderer;
        this.camera = camera;
        this.inputSystem = inputSystem;
        this.onUpdate = onUpdate;
        this.clock = new THREE.Clock();
        this.running = false;
        this.disposed = false;
        this.frameId = 0;
        this.onResize = () => {
            this.camera.aspect = window.innerWidth / window.innerHeight;
            this.camera.updateProjectionMatrix();
            this.renderer.setSize(window.innerWidth, window.innerHeight);
        };
        window.addEventListener('resize', this.onResize);
    }

    start() {
        if (this.running || this.disposed) return;
        this.running = true;
        const frame = () => {
            if (!this.running) return;
            this.frameId = requestAnimationFrame(frame);
            const deltaTime = Math.min(this.clock.getDelta(), 0.05);
            this.world.tick(deltaTime);
            this.inputSystem.clearFrameInput();
            this.onUpdate(deltaTime);
            this.renderer.render(this.world.scene, this.camera);
        };
        this.clock.start();
        this.frameId = requestAnimationFrame(frame);
    }

    stop() {
        if (!this.running) return;
        this.running = false;
        cancelAnimationFrame(this.frameId);
        this.clock.stop();
    }

    dispose() {
        if (this.disposed) return;
        this.stop();
        this.disposed = true;
        window.removeEventListener('resize', this.onResize);
        this.inputSystem.dispose();
        this.world.dispose();
    }
}

export class CapsuleComponent extends ActorComponent {
    constructor(radius = 0.38, height = 1.85) {
        super();
        this.radius = radius;
        this.height = height;
    }
}

export class CharacterMovementComponent extends ActorComponent {
    constructor(collisionWorld) {
        super();
        this.collisionWorld = collisionWorld;
        this.moveInput = new THREE.Vector3();
        this.walkSpeed = 4.5;
        this.runSpeed = 7.5;
        this.acceleration = 28;
        this.deceleration = 22;
        this.jumpSpeed = 7.2;
        this.gravity = 20;
        this.grounded = true;
        this.jumpHeld = false;
        this.jumpReleaseMultiplier = 0.45;
        this.sprinting = false;
        this.horizontalSpeed = 0;
        this.orientRotationToMovement = false;
        this.rotationRate = THREE.MathUtils.degToRad(360);
    }

    setMoveInput(direction, sprinting) {
        this.moveInput.copy(direction);
        this.sprinting = sprinting;
    }

    jump() {
        if (!this.grounded) return;
        this.owner.velocity.y = this.jumpSpeed;
        this.grounded = false;
        this.jumpHeld = true;
    }

    stopJumping() {
        if (!this.jumpHeld) return;
        this.jumpHeld = false;
        if (!this.grounded && this.owner.velocity.y > 0) {
            this.owner.velocity.y *= this.jumpReleaseMultiplier;
        }
    }

    tick(deltaTime) {
        const owner = this.owner;
        const capsule = owner.capsuleComponent;
        const maxSpeed = this.sprinting ? this.runSpeed : this.walkSpeed;
        const targetVelocity = this.moveInput.clone().multiplyScalar(maxSpeed);
        const rate = this.moveInput.lengthSq() > 0 ? this.acceleration : this.deceleration;
        const blend = Math.min(1, rate * deltaTime);

        owner.velocity.x = THREE.MathUtils.lerp(owner.velocity.x, targetVelocity.x, blend);
        owner.velocity.z = THREE.MathUtils.lerp(owner.velocity.z, targetVelocity.z, blend);
        this.horizontalSpeed = Math.hypot(owner.velocity.x, owner.velocity.z);
        if (this.orientRotationToMovement && this.moveInput.lengthSq() > 0) {
            const targetYaw = Math.atan2(-this.moveInput.x, -this.moveInput.z);
            const yawDelta = Math.atan2(
                Math.sin(targetYaw - owner.rotation.y),
                Math.cos(targetYaw - owner.rotation.y)
            );
            const maxTurn = this.rotationRate * deltaTime;
            owner.rotation.y += THREE.MathUtils.clamp(yawDelta, -maxTurn, maxTurn);
        }

        const nextPosition = owner.position.clone();
        nextPosition.x += owner.velocity.x * deltaTime;
        if (!this.collisionWorld.isBlocked(nextPosition, capsule)) {
            owner.position.x = nextPosition.x;
        } else {
            owner.velocity.x = 0;
        }

        nextPosition.copy(owner.position);
        nextPosition.z += owner.velocity.z * deltaTime;
        if (!this.collisionWorld.isBlocked(nextPosition, capsule)) {
            owner.position.z = nextPosition.z;
        } else {
            owner.velocity.z = 0;
        }

        if (!this.grounded) {
            owner.velocity.y -= this.gravity * deltaTime;
            owner.position.y += owner.velocity.y * deltaTime;
            if (owner.position.y <= 0) {
                owner.position.y = 0;
                owner.velocity.y = 0;
                this.grounded = true;
                this.jumpHeld = false;
            }
        }
    }
}

export class AnimationInstance {
    constructor(owner, model, clips) {
        this.owner = owner;
        this.model = model;
        this.mixer = new THREE.AnimationMixer(model);
        this.actions = new Map(clips.map((clip) => [
            clip.name.toLowerCase(),
            this.mixer.clipAction(clip)
        ]));
        this.activeAction = null;
        this.currentState = 'Loading';
        this.onFinished = (event) => this.onAnimationFinished(event);
        this.mixer.addEventListener('finished', this.onFinished);
    }

    findAction(...names) {
        for (const name of names) {
            const action = this.actions.get(name.toLowerCase());
            if (action) return action;
        }
        for (const [clipName, action] of this.actions) {
            if (names.some((name) => clipName.includes(name.toLowerCase()))) return action;
        }
        return null;
    }

    playAction(action, {
        loop = THREE.LoopRepeat,
        repetitions = Infinity,
        clampWhenFinished = false,
        fadeDuration = 0.12
    } = {}) {
        if (!action) return false;

        action.reset();
        action.setLoop(loop, repetitions);
        action.clampWhenFinished = clampWhenFinished;
        action.setEffectiveTimeScale(1);
        action.setEffectiveWeight(1);
        if (fadeDuration > 0) action.fadeIn(fadeDuration);
        action.play();

        if (this.activeAction && this.activeAction !== action) {
            this.activeAction.fadeOut(fadeDuration);
        }
        this.activeAction = action;
        this.currentState = action.getClip().name;
        return true;
    }

    onAnimationFinished() {}

    tick(deltaTime) {
        this.mixer.update(deltaTime);
    }

    dispose() {
        this.mixer.removeEventListener('finished', this.onFinished);
        this.mixer.stopAllAction();
        this.mixer.uncacheRoot(this.model);
    }
}

export class SkeletalMeshComponent extends ActorComponent {
    constructor() {
        super();
        this.modelRoot = new THREE.Group();
        this.modelRoot.visible = false;
        this.modelRoot.rotation.y = Math.PI;
        this.animationInstance = null;
        this.loadedModel = null;
        this.sockets = new Map();
        this.rootInverse = new THREE.Matrix4();
    }

    onAttach(owner) {
        owner.add(this.modelRoot);
    }

    createSocket(name, boneMatcher, offset = {}) {
        if (this.sockets.has(name)) {
            throw new Error(`A skeletal mesh socket named "${name}" already exists.`);
        }
        const object = new THREE.Group();
        object.name = name;
        object.visible = false;
        this.modelRoot.add(object);

        const position = offset.position ?? new THREE.Vector3();
        const rotation = offset.rotation ?? new THREE.Euler();
        const scale = offset.scale ?? new THREE.Vector3(1, 1, 1);
        const definition = {
            object,
            boneMatcher,
            bone: null,
            boundModel: null,
            offsetMatrix: new THREE.Matrix4().compose(
                position,
                new THREE.Quaternion().setFromEuler(rotation),
                scale
            ),
            relativeMatrix: new THREE.Matrix4(),
            position: new THREE.Vector3(),
            rotation: new THREE.Quaternion(),
            scale: new THREE.Vector3()
        };
        this.sockets.set(name, definition);
        return object;
    }

    updateSockets() {
        if (!this.loadedModel) {
            for (const { object } of this.sockets.values()) object.visible = false;
            return;
        }

        this.modelRoot.updateWorldMatrix(true, false);
        this.rootInverse.copy(this.modelRoot.matrixWorld).invert();
        for (const definition of this.sockets.values()) {
            if (definition.boundModel !== this.loadedModel) {
                definition.boundModel = this.loadedModel;
                definition.bone = null;
                this.loadedModel.traverse((node) => {
                    if (!definition.bone && definition.boneMatcher(node)) definition.bone = node;
                });
                if (!definition.bone) {
                    console.error(`Could not bind socket "${definition.object.name}" to a bone in the loaded rig.`);
                }
            }
            if (!definition.bone) {
                definition.object.visible = false;
                continue;
            }

            definition.bone.updateWorldMatrix(true, false);
            definition.relativeMatrix
                .multiplyMatrices(this.rootInverse, definition.bone.matrixWorld)
                .multiply(definition.offsetMatrix);
            definition.relativeMatrix.decompose(
                definition.position,
                definition.rotation,
                definition.scale
            );
            definition.object.position.copy(definition.position);
            definition.object.quaternion.copy(definition.rotation);
            definition.object.scale.copy(definition.scale);
            definition.object.visible = true;
        }
    }

    endPlay() {
        this.disposeLoadedModel();
    }

    async loadModel(url, createAnimationInstance) {
        this.disposeLoadedModel();
        const gltf = await new GLTFLoader().loadAsync(url);
        const model = gltf.scene;
        let animationInstance;
        try {
            model.updateMatrixWorld(true);
            const bounds = new THREE.Box3().setFromObject(model, true);
            const modelHeight = bounds.getSize(new THREE.Vector3()).y;
            if (!Number.isFinite(modelHeight) || modelHeight < 0.1) {
                throw new Error('The model has no measurable height.');
            }
            if (gltf.animations.length === 0) {
                throw new Error('The model does not contain animation clips.');
            }

            model.scale.multiplyScalar(this.owner.capsuleComponent.height / modelHeight);
            model.updateMatrixWorld(true);
            const normalizedBounds = new THREE.Box3().setFromObject(model, true);
            model.position.x -= (normalizedBounds.min.x + normalizedBounds.max.x) / 2;
            model.position.y -= normalizedBounds.min.y;
            model.position.z -= (normalizedBounds.min.z + normalizedBounds.max.z) / 2;
            model.traverse((node) => {
                if (node.isMesh) {
                    node.castShadow = true;
                    node.receiveShadow = true;
                }
            });

            animationInstance = createAnimationInstance(model, gltf.animations);
            if (!(animationInstance instanceof AnimationInstance)) {
                throw new Error('Animation factory must return an AnimationInstance.');
            }
        } catch (error) {
            this.disposeModelResources(model);
            throw error;
        }

        this.modelRoot.add(model);
        this.modelRoot.visible = true;
        this.loadedModel = model;
        this.animationInstance = animationInstance;
        this.owner.animationInstance = animationInstance;
        return gltf.animations.map((clip) => clip.name);
    }

    disposeLoadedModel() {
        this.animationInstance?.dispose();
        if (this.loadedModel) {
            this.modelRoot.remove(this.loadedModel);
            this.disposeModelResources(this.loadedModel);
        }
        this.modelRoot.visible = false;
        this.animationInstance = null;
        if (this.owner) this.owner.animationInstance = null;
        this.loadedModel = null;
    }

    disposeModelResources(model) {
        model.traverse((node) => {
            node.geometry?.dispose();
            const materials = Array.isArray(node.material) ? node.material : [node.material];
            for (const material of materials) {
                if (!material) continue;
                for (const value of Object.values(material)) {
                    if (value?.isTexture) value.dispose();
                }
                material.dispose();
            }
        });
    }

    tick(deltaTime) {
        this.animationInstance?.tick(deltaTime);
        this.updateSockets();
    }
}

export class Character extends Pawn {
    constructor(collisionWorld) {
        super();
        this.animationInstance = null;
        this.capsuleComponent = this.addComponent(new CapsuleComponent());
        this.movementComponent = this.addComponent(new CharacterMovementComponent(collisionWorld));
        this.meshComponent = this.addComponent(new SkeletalMeshComponent());
    }

    jump() {
        this.movementComponent.jump();
    }

    stopJumping() {
        this.movementComponent.stopJumping();
    }
}

export class CollisionWorld {
    constructor(halfExtent = 26) {
        this.halfExtent = halfExtent;
        this.blockers = [];
    }

    addBlocker(x, z, width, depth, height) {
        const blocker = {
            minX: x - width / 2,
            maxX: x + width / 2,
            minZ: z - depth / 2,
            maxZ: z + depth / 2,
            minY: 0,
            maxY: height
        };
        this.blockers.push(blocker);
        return blocker;
    }

    removeBlocker(blocker) {
        const index = this.blockers.indexOf(blocker);
        if (index >= 0) this.blockers.splice(index, 1);
    }

    isBlocked(position, capsule) {
        const radius = capsule.radius;
        if (
            Math.abs(position.x) + radius > this.halfExtent ||
            Math.abs(position.z) + radius > this.halfExtent
        ) {
            return true;
        }

        return this.blockers.some((blocker) => (
            position.y < blocker.maxY &&
            position.y + capsule.height > blocker.minY &&
            position.x + radius > blocker.minX &&
            position.x - radius < blocker.maxX &&
            position.z + radius > blocker.minZ &&
            position.z - radius < blocker.maxZ
        ));
    }
}

export class SpringArmComponent extends ActorComponent {
    constructor(camera, collisionWorld) {
        super();
        this.camera = camera;
        this.collisionWorld = collisionWorld;
        this.targetOffset = new THREE.Vector3(0, 1.25, 0);
        this.targetArmLength = 7.5;
        this.minArmLength = 4;
        this.maxArmLength = 12;
        this.yaw = 0;
        this.pitch = 0.28;
        this.usePawnControlRotation = false;
        this.cameraLagSpeed = 10;
        this.probeRadius = 0.22;
        this.probeHeight = 0.35;
        this.pivot = new THREE.Vector3();
        this.direction = new THREE.Vector3();
        this.desiredPosition = new THREE.Vector3();
        this.currentPosition = new THREE.Vector3();
        this.probePosition = new THREE.Vector3();
        this.initialized = false;
        this.probeCapsule = { radius: this.probeRadius, height: this.probeHeight };
    }

    setControlRotation(yaw, pitch) {
        this.yaw = yaw;
        this.pitch = pitch;
    }

    tick(deltaTime) {
        const controlRotation = this.usePawnControlRotation
            ? this.owner.controller?.getControlRotation()
            : null;
        if (controlRotation) {
            this.setControlRotation(controlRotation.yaw, controlRotation.pitch);
        }

        this.pivot.set(
            this.owner.position.x + this.targetOffset.x,
            this.owner.position.y + this.targetOffset.y,
            this.owner.position.z + this.targetOffset.z
        );

        const horizontalDistance = Math.cos(this.pitch) * this.targetArmLength;
        this.desiredPosition.set(
            this.pivot.x + Math.sin(this.yaw) * horizontalDistance,
            this.pivot.y + Math.sin(this.pitch) * this.targetArmLength,
            this.pivot.z + Math.cos(this.yaw) * horizontalDistance
        );
        this.direction.copy(this.desiredPosition).sub(this.pivot).normalize();

        const armLength = this.resolveArmLength();
        this.desiredPosition.copy(this.pivot).addScaledVector(this.direction, armLength);
        if (!this.initialized) {
            this.currentPosition.copy(this.desiredPosition);
            this.initialized = true;
        } else if (armLength < this.targetArmLength) {
            this.currentPosition.copy(this.desiredPosition);
        } else {
            const blend = 1 - Math.exp(-this.cameraLagSpeed * deltaTime);
            this.currentPosition.lerp(this.desiredPosition, blend);
        }

        this.camera.position.copy(this.currentPosition);
        this.camera.lookAt(this.pivot);
    }

    resolveArmLength() {
        const step = Math.max(this.probeRadius, 0.1);
        const sampleCount = Math.ceil(this.targetArmLength / step);
        let safeDistance = 0;

        for (let index = 1; index <= sampleCount; index += 1) {
            const distance = Math.min(index * step, this.targetArmLength);
            this.probePosition.copy(this.pivot).addScaledVector(this.direction, distance);
            if (
                this.probePosition.y < this.probeHeight ||
                this.collisionWorld.isBlocked(this.probePosition, this.probeCapsule)
            ) {
                return Math.max(0, safeDistance - this.probeRadius);
            }
            safeDistance = distance;
        }
        return this.targetArmLength;
    }
}

export class InputMappingContext {
    constructor() {
        this.actions = new Map();
        this.axes = new Map();
    }

    bindAction(actionName, keyCodes) {
        this.actions.set(actionName, new Set(keyCodes));
        return this;
    }

    bindAxis(actionName, keyScales) {
        this.axes.set(actionName, new Map(Object.entries(keyScales)));
        return this;
    }
}

export class InputSystem {
    constructor(target = window) {
        this.target = target;
        this.keys = new Set();
        this.pressed = new Set();
        this.mappingContexts = [];
        this.contextSequence = 0;
        this.pointerElement = null;
        this.pointerLocked = false;
        this.mouseLookEnabled = false;
        this.pointerLockFallbackWarned = false;
        this.pointerDeltaX = 0;
        this.pointerDeltaY = 0;
        this.wheelDelta = 0;
        this.onKeyDown = (event) => {
            const target = event.target;
            if (
                target instanceof HTMLElement &&
                (['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName) || target.isContentEditable)
            ) {
                return;
            }
            if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.code)) {
                event.preventDefault();
            }
            if (event.code === 'Escape' && this.mouseLookEnabled) {
                this.mouseLookEnabled = false;
                if (this.pointerLocked) document.exitPointerLock();
            }
            if (!event.repeat) this.pressed.add(event.code);
            this.keys.add(event.code);
        };
        this.onKeyUp = (event) => this.keys.delete(event.code);
        this.onBlur = () => {
            this.keys.clear();
            this.pressed.clear();
            this.mouseLookEnabled = false;
            this.pointerDeltaX = 0;
            this.pointerDeltaY = 0;
            this.wheelDelta = 0;
        };
        this.target.addEventListener('keydown', this.onKeyDown);
        this.target.addEventListener('keyup', this.onKeyUp);
        this.target.addEventListener('blur', this.onBlur);
        this.onPointerDown = (event) => {
            if (event.button !== 0) return;
            this.keys.add('Mouse0');
            this.pressed.add('Mouse0');
            this.mouseLookEnabled = true;
            if (typeof this.pointerElement.requestPointerLock !== 'function') return;

            const request = this.pointerElement.requestPointerLock();
            if (request && typeof request.catch === 'function') {
                request.catch((error) => {
                    if (this.pointerLocked) return;
                    this.warnPointerLockUnavailable(error);
                });
            }
        };
        this.onPointerUp = (event) => {
            if (event.button === 0) this.keys.delete('Mouse0');
        };
        this.onPointerCancel = () => this.keys.delete('Mouse0');
        this.onPointerMove = (event) => {
            if (!this.pointerLocked && !this.mouseLookEnabled) return;
            this.pointerDeltaX += event.movementX;
            this.pointerDeltaY += event.movementY;
        };
        this.onPointerLockChange = () => {
            const wasPointerLocked = this.pointerLocked;
            this.pointerLocked = document.pointerLockElement === this.pointerElement;
            if (this.pointerLocked) this.mouseLookEnabled = true;
            else if (wasPointerLocked) this.mouseLookEnabled = false;
        };
        this.onPointerLockError = () => {
            if (this.pointerLocked) return;
            this.warnPointerLockUnavailable();
            this.mouseLookEnabled = true;
        };
        this.onOutsidePointerDown = (event) => {
            if (event.target !== this.pointerElement && !this.pointerLocked) {
                this.mouseLookEnabled = false;
            }
        };
        this.onWheel = (event) => {
            this.wheelDelta += event.deltaY;
            event.preventDefault();
        };
    }

    addMappingContext(context, priority = 0) {
        this.removeMappingContext(context);
        this.mappingContexts.push({
            context,
            priority,
            sequence: this.contextSequence++
        });
        this.mappingContexts.sort((a, b) => b.priority - a.priority || b.sequence - a.sequence);
        return context;
    }

    removeMappingContext(context) {
        this.mappingContexts = this.mappingContexts.filter((entry) => entry.context !== context);
    }

    attachMouseLook(element) {
        if (this.pointerElement === element) return;
        this.detachMouseLook();
        this.pointerElement = element;
        element.addEventListener('pointerdown', this.onPointerDown);
        element.addEventListener('wheel', this.onWheel, { passive: false });
        document.addEventListener('pointermove', this.onPointerMove);
        document.addEventListener('pointerup', this.onPointerUp);
        document.addEventListener('pointercancel', this.onPointerCancel);
        document.addEventListener('pointerlockchange', this.onPointerLockChange);
        document.addEventListener('pointerlockerror', this.onPointerLockError);
        document.addEventListener('pointerdown', this.onOutsidePointerDown);
    }

    warnPointerLockUnavailable(error) {
        if (this.pointerLockFallbackWarned) return;
        this.pointerLockFallbackWarned = true;
        console.warn('Pointer lock is unavailable; mouse look remains active with the cursor visible.', error);
    }

    detachMouseLook() {
        if (!this.pointerElement) return;
        this.pointerElement.removeEventListener('pointerdown', this.onPointerDown);
        this.pointerElement.removeEventListener('wheel', this.onWheel);
        document.removeEventListener('pointermove', this.onPointerMove);
        document.removeEventListener('pointerup', this.onPointerUp);
        document.removeEventListener('pointercancel', this.onPointerCancel);
        document.removeEventListener('pointerlockchange', this.onPointerLockChange);
        document.removeEventListener('pointerlockerror', this.onPointerLockError);
        document.removeEventListener('pointerdown', this.onOutsidePointerDown);
        if (document.pointerLockElement === this.pointerElement) document.exitPointerLock();
        this.pointerElement = null;
        this.pointerLocked = false;
        this.mouseLookEnabled = false;
    }

    findBinding(actionName, bindingType) {
        for (const { context } of this.mappingContexts) {
            const bindings = bindingType === 'axis' ? context.axes : context.actions;
            const binding = bindings.get(actionName);
            if (binding) return binding;
        }
        return null;
    }

    getAxisValue(actionName) {
        const bindings = this.findBinding(actionName, 'axis');
        if (!bindings) return 0;
        let value = 0;
        for (const [keyCode, scale] of bindings) {
            if (this.keys.has(keyCode)) value += scale;
        }
        return THREE.MathUtils.clamp(value, -1, 1);
    }

    isActionDown(actionName) {
        const action = this.findBinding(actionName, 'action');
        if (action) return [...action].some((keyCode) => this.keys.has(keyCode));
        return Math.abs(this.getAxisValue(actionName)) > 0;
    }

    consumeActionPressed(actionName) {
        const action = this.findBinding(actionName, 'action');
        if (!action) return false;
        for (const keyCode of action) {
            if (this.pressed.delete(keyCode)) return true;
        }
        return false;
    }

    consumePointerDelta() {
        const delta = {
            x: this.pointerDeltaX,
            y: this.pointerDeltaY,
            wheel: this.wheelDelta
        };
        this.pointerDeltaX = 0;
        this.pointerDeltaY = 0;
        this.wheelDelta = 0;
        return delta;
    }

    clearFrameInput() {
        this.pressed.clear();
        this.pointerDeltaX = 0;
        this.pointerDeltaY = 0;
        this.wheelDelta = 0;
    }

    dispose() {
        this.target.removeEventListener('keydown', this.onKeyDown);
        this.target.removeEventListener('keyup', this.onKeyUp);
        this.target.removeEventListener('blur', this.onBlur);
        this.detachMouseLook();
        this.keys.clear();
        this.pressed.clear();
        this.mappingContexts = [];
    }
}
