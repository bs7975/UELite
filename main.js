import * as THREE from 'three';
import {
    Actor,
    Character,
    CollisionWorld,
    GameEngine,
    GameWorld,
    InputSystem
} from './engine.js';
import { EnemyAnimationInstance } from './EnemyAnim.js';
import {
    DamageableComponent,
    HurtboxComponent,
    InteractableComponent,
    Player
} from './player.js';
import { GameEvents } from './game-events.js';
import { PlayerController } from './PlayerController.js';
import { GameHUD } from './game-hud.js';

const GAME_CONFIG = {
    player: {
        movement: {
            walkSpeed: 4.5,
            runSpeed: 7.5,
            rotationRate: 500
        },
        weapon: {
            damage: 25,
            minimumAttackDuration: 0.42,
            cooldownDuration: 0.55
        }
    },
    trainingTarget: {
        health: 100,
        hurtbox: {
            radius: 0.55,
            offset: [0, 0.95, 0]
        }
    }
};

const PLAYER_RIG = {
    id: 'UAL1',
    url: new URL('./assets/UAL1_Standard.glb', import.meta.url).href
};
const WEAPON_ASSET = new URL('./assets/Sword.fbx', import.meta.url).href;

function createTrainingLevel({ scene, world, collisionWorld }) {
    scene.add(new THREE.HemisphereLight(0xdff2ff, 0x4a5c50, 2.0));
    const sunlight = new THREE.DirectionalLight(0xffedcf, 3.2);
    sunlight.position.set(-12, 22, 9);
    sunlight.castShadow = true;
    sunlight.shadow.mapSize.set(2048, 2048);
    sunlight.shadow.camera.left = -34;
    sunlight.shadow.camera.right = 34;
    sunlight.shadow.camera.top = 34;
    sunlight.shadow.camera.bottom = -34;
    scene.add(sunlight);

    const ground = new THREE.Mesh(
        new THREE.PlaneGeometry(64, 64),
        new THREE.MeshStandardMaterial({ color: 0x596c5c, roughness: 0.94 })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    scene.add(ground);

    const grid = new THREE.GridHelper(64, 64, 0xb5c7b5, 0x819282);
    grid.position.y = 0.015;
    grid.material.transparent = true;
    grid.material.opacity = 0.2;
    scene.add(grid);

    const boxMaterial = new THREE.MeshStandardMaterial({ color: 0x9b7856, roughness: 0.82 });
    const greenMaterial = new THREE.MeshStandardMaterial({ color: 0x527a56, roughness: 0.9 });
    const wallMaterial = new THREE.MeshStandardMaterial({ color: 0x74818a, roughness: 0.88 });

    function addBox(x, z, width, depth, height, material = boxMaterial) {
        const box = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material);
        box.position.set(x, height / 2, z);
        box.castShadow = true;
        box.receiveShadow = true;
        scene.add(box);
        collisionWorld.addBlocker(x, z, width, depth, height);
    }

    for (const [x, z] of [[-5, -4], [4, -7], [8, 3], [-9, 6], [2, 10]]) {
        addBox(x, z, 2.2, 2.2, 1.6);
        const lid = new THREE.Mesh(
            new THREE.BoxGeometry(2.28, 0.12, 2.28),
            new THREE.MeshStandardMaterial({ color: 0xb38a5d, roughness: 0.7 })
        );
        lid.position.set(x, 1.64, z);
        lid.castShadow = true;
        scene.add(lid);
    }

    for (const [x, z] of [[-14, -10], [14, -11], [-15, 11], [14, 14]]) {
        const trunk = new THREE.Mesh(
            new THREE.CylinderGeometry(0.22, 0.3, 2.2, 8),
            new THREE.MeshStandardMaterial({ color: 0x604a36, roughness: 1 })
        );
        trunk.position.set(x, 1.1, z);
        trunk.castShadow = true;
        scene.add(trunk);

        const crown = new THREE.Mesh(new THREE.IcosahedronGeometry(1.35, 1), greenMaterial);
        crown.position.set(x, 2.8, z);
        crown.castShadow = true;
        scene.add(crown);
        collisionWorld.addBlocker(x, z, 0.8, 0.8, 2.2);
    }

    addBox(0, -26, 54, 1, 3, wallMaterial);
    addBox(0, 26, 54, 1, 3, wallMaterial);
    addBox(-26, 0, 1, 54, 3, wallMaterial);
    addBox(26, 0, 1, 54, 3, wallMaterial);

    const targetActor = new Character(collisionWorld);
    targetActor.position.set(-0.6, 0, -7.5);
    const targetBlocker = collisionWorld.addBlocker(-0.6, -7.5, 0.8, 0.8, 1.9);
    const target = {
        actor: targetActor,
        damage: null,
        loaded: false,
        loadError: null
    };
    target.damage = targetActor.addComponent(
        new DamageableComponent(GAME_CONFIG.trainingTarget.health)
    );
    targetActor.addComponent(new HurtboxComponent({
        radius: GAME_CONFIG.trainingTarget.hurtbox.radius,
        offset: new THREE.Vector3(...GAME_CONFIG.trainingTarget.hurtbox.offset)
    }));
    const targetInteractable = targetActor.addComponent(new InteractableComponent(
        '查看训练目标',
        () => `训练目标：${target.damage.health} / ${target.damage.maxHealth}`
    ));
    const unsubscribeHealthChanged = world.events.on(
        GameEvents.HEALTH_CHANGED,
        ({ actor, health }) => {
            if (actor === targetActor) targetActor.animationInstance?.playHit(health === 0);
        }
    );
    const unsubscribeDefeated = world.events.on(
        GameEvents.ACTOR_DEFEATED,
        ({ actor }) => {
            if (actor !== targetActor) return;
            collisionWorld.removeBlocker(targetBlocker);
            targetInteractable.isEnabled = false;
        }
    );
    world.addActor(targetActor);
    targetActor.meshComponent.loadModel(
        new URL('./assets/UAL2_Standard.glb', import.meta.url).href,
        (model, clips) => new EnemyAnimationInstance(targetActor, model, clips)
    ).catch((error) => {
        target.loadError = error.message;
        console.error('Could not load the training enemy model and hit-reaction animation.', error);
    }).then(() => {
        if (!target.loadError) target.loaded = true;
    });

    const supplyCrate = new Actor();
    supplyCrate.position.set(2.2, 0, -3.2);
    const crateBody = new THREE.Mesh(
        new THREE.BoxGeometry(0.9, 0.65, 0.8),
        new THREE.MeshStandardMaterial({ color: 0x8c653f, roughness: 0.88 })
    );
    crateBody.position.y = 0.36;
    crateBody.castShadow = true;
    crateBody.receiveShadow = true;
    supplyCrate.add(crateBody);

    const crateLid = new THREE.Group();
    crateLid.position.set(0, 0.74, 0.4);
    const crateLidMesh = new THREE.Mesh(
        new THREE.BoxGeometry(0.96, 0.14, 0.86),
        new THREE.MeshStandardMaterial({ color: 0xb48a54, roughness: 0.76 })
    );
    crateLidMesh.position.z = -0.4;
    crateLidMesh.castShadow = true;
    crateLid.add(crateLidMesh);
    supplyCrate.add(crateLid);
    collisionWorld.addBlocker(2.2, -3.2, 0.95, 0.85, 0.9);
    supplyCrate.addComponent(new InteractableComponent(
        '打开补给箱',
        (_interactor, interactable) => {
            interactable.isEnabled = false;
            crateLid.rotation.x = -Math.PI * 0.48;
            return '补给箱已打开。';
        }
    ));
    world.addActor(supplyCrate);

    return {
        target,
        dispose() {
            unsubscribeHealthChanged();
            unsubscribeDefeated();
        }
    };
}

class ThirdPersonGame {
    constructor() {
        this.scene = new THREE.Scene();
        this.scene.background = new THREE.Color(0x9bc8e8);
        this.scene.fog = new THREE.Fog(0x9bc8e8, 34, 88);

        this.camera = new THREE.PerspectiveCamera(
            58,
            window.innerWidth / window.innerHeight,
            0.1,
            140
        );
        this.renderer = new THREE.WebGLRenderer({
            antialias: true,
            powerPreference: 'high-performance'
        });
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        this.renderer.setSize(window.innerWidth, window.innerHeight);
        this.renderer.shadowMap.enabled = true;
        this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        this.renderer.outputColorSpace = THREE.SRGBColorSpace;
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.renderer.toneMappingExposure = 1.1;
        this.renderer.domElement.id = 'game-canvas';
        document.body.appendChild(this.renderer.domElement);

        this.collisionWorld = new CollisionWorld();
        this.inputSystem = new InputSystem();
        this.inputSystem.attachMouseLook(this.renderer.domElement);

        this.world = new GameWorld(this.scene);
        this.trainingLevel = createTrainingLevel({
            scene: this.scene,
            world: this.world,
            collisionWorld: this.collisionWorld
        });

        this.player = new Player(
            this.collisionWorld,
            this.inputSystem,
            this.camera,
            this.world,
            GAME_CONFIG.player
        );
        this.world.addActor(this.player);

        const playerController = new PlayerController(this.inputSystem);
        playerController.possess(this.player);
        this.world.addController(playerController);

        this.hud = new GameHUD(
            this.player,
            this.trainingLevel.target,
            document.querySelector('#game-hud-canvas'),
            this.world.events
        );
        this.resizeHUD = () => this.hud.resize(
            window.innerWidth,
            window.innerHeight,
            window.devicePixelRatio || 1
        );
        this.resizeHUD();
        window.addEventListener('resize', this.resizeHUD);
        this.gameEngine = new GameEngine(
            this.world,
            this.renderer,
            this.camera,
            this.inputSystem,
            (deltaTime) => this.hud.update(deltaTime)
        );
        this.started = false;
        this.disposed = false;
    }

    start() {
        if (this.started || this.disposed) return;
        this.started = true;
        this.gameEngine.start();
        this.loadWeaponModel();
        this.loadPlayerRig();
    }

    async loadWeaponModel() {
        this.hud.setWeaponLoading();
        try {
            await this.player.weaponComponent.loadWeaponModel(WEAPON_ASSET);
            this.hud.setWeaponReady();
        } catch (error) {
            this.hud.setWeaponError(error);
            console.error('Could not load the Sword.fbx weapon model.', error);
        }
    }

    async loadPlayerRig() {
        const { id: rigId, url } = PLAYER_RIG;
        this.hud.setRigLoading(rigId);
        try {
            const animationNames = await this.player.loadAnimationSet(url);
            this.hud.setRigReady(rigId, animationNames);
        } catch (error) {
            this.hud.setRigError(rigId, error);
            console.error(`Could not load ${rigId} model and matching animation clips.`, error);
        }
    }

    dispose() {
        if (this.disposed) return;
        this.disposed = true;
        window.removeEventListener('resize', this.resizeHUD);
        this.trainingLevel.dispose();
        this.hud.dispose();
        this.gameEngine.dispose();
        this.renderer.dispose();
        this.renderer.domElement.remove();
    }
}

const game = new ThirdPersonGame();
game.start();
window.addEventListener('pagehide', () => game.dispose(), { once: true });
