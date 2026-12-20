import * as THREE from 'three';
import { Controller, InputMappingContext } from './engine.js';

export class PlayerController extends Controller {
    constructor(inputSystem) {
        super();
        this.inputSystem = inputSystem;
        this.sensitivity = 0.0025;
        this.forwardDirection = new THREE.Vector3();
        this.rightDirection = new THREE.Vector3();
        this.moveDirection = new THREE.Vector3();
        this.setControlRotation(0, 0.28);
        this.inputMappingContext = this.setupInputComponent();
    }

    setupInputComponent() {
        const context = new InputMappingContext()
            .bindAxis('MoveForward', {
                KeyW: 1,
                ArrowUp: 1,
                KeyS: -1,
                ArrowDown: -1
            })
            .bindAxis('MoveRight', {
                KeyD: 1,
                ArrowRight: 1,
                KeyA: -1,
                ArrowLeft: -1
            })
            .bindAction('Jump', ['Space'])
            .bindAction('Sprint', ['ShiftLeft', 'ShiftRight'])
            .bindAction('Attack', ['Mouse0', 'KeyF'])
            .bindAction('Interact', ['KeyE']);
        return this.inputSystem.addMappingContext(context);
    }

    moveForward(value) {
        if (!this.pawn || value === 0) return;
        const { yaw } = this.getControlRotation();
        this.forwardDirection.set(-Math.sin(yaw), 0, -Math.cos(yaw));
        this.moveDirection.addScaledVector(this.forwardDirection, value);
    }

    moveRight(value) {
        if (!this.pawn || value === 0) return;
        const { yaw } = this.getControlRotation();
        this.rightDirection.set(Math.cos(yaw), 0, -Math.sin(yaw));
        this.moveDirection.addScaledVector(this.rightDirection, value);
    }

    turn(value) {
        if (!this.pawn || value === 0) return;
        this.addYawInput(value);
    }

    lookUp(value) {
        if (!this.pawn || value === 0) return;
        const { yaw, pitch } = this.getControlRotation();
        this.setControlRotation(
            yaw,
            THREE.MathUtils.clamp(pitch + value, -0.12, 0.95)
        );
    }

    tick() {
        if (!this.pawn) return;

        this.moveDirection.set(0, 0, 0);
        this.moveForward(this.inputSystem.getAxisValue('MoveForward'));
        this.moveRight(this.inputSystem.getAxisValue('MoveRight'));
        this.moveDirection.normalize();
        this.pawn.movementComponent.setMoveInput(
            this.moveDirection,
            this.inputSystem.isActionDown('Sprint')
        );
        if (this.inputSystem.consumeActionPressed('Jump')) {
            this.pawn.jump();
        }
        if (!this.inputSystem.isActionDown('Jump')) this.pawn.stopJumping();

        const mouseDelta = this.inputSystem.consumePointerDelta();
        this.turn(-mouseDelta.x * this.sensitivity);
        this.lookUp(mouseDelta.y * this.sensitivity);
        const springArm = this.pawn.springArmComponent;
        if (springArm) {
            springArm.targetArmLength = THREE.MathUtils.clamp(
                springArm.targetArmLength + mouseDelta.wheel * 0.006,
                springArm.minArmLength,
                springArm.maxArmLength
            );
        }
    }

    dispose() {
        this.inputSystem.removeMappingContext(this.inputMappingContext);
        super.dispose();
    }
}
