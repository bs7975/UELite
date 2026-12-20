import { GameEvents } from './game-events.js';

const COLORS = {
    panel: 'rgba(15, 20, 25, 0.78)',
    line: 'rgba(255, 255, 255, 0.14)',
    text: '#f5f4ef',
    muted: '#a9aaa8',
    accent: '#e7b45b',
    danger: '#ffd2cc'
};

function roundedRect(context, x, y, width, height, radius, fill, stroke) {
    const r = Math.min(radius, width / 2, height / 2);
    context.beginPath();
    context.moveTo(x + r, y);
    context.arcTo(x + width, y, x + width, y + height, r);
    context.arcTo(x + width, y + height, x, y + height, r);
    context.arcTo(x, y + height, x, y, r);
    context.arcTo(x, y, x + width, y, r);
    context.closePath();
    if (fill) {
        context.fillStyle = fill;
        context.fill();
    }
    if (stroke) {
        context.strokeStyle = stroke;
        context.stroke();
    }
}

function wrapItems(context, items, maxWidth, separator) {
    const lines = [];
    let line = '';
    for (const item of items) {
        const next = line ? `${line}${separator}${item}` : item;
        if (line && context.measureText(next).width > maxWidth) {
            lines.push(line);
            line = item;
        } else {
            line = next;
        }
    }
    if (line) lines.push(line);
    return lines;
}

function wrapText(context, text, maxWidth) {
    const lines = [];
    let line = '';
    for (const character of text) {
        const next = line + character;
        if (line && context.measureText(next).width > maxWidth) {
            lines.push(line);
            line = character;
        } else {
            line = next;
        }
    }
    if (line) lines.push(line);
    return lines;
}

export class GameHUD {
    constructor(player, target, canvas, events) {
        if (!canvas) throw new Error('GameHUD requires a canvas surface.');
        if (!events) throw new Error('GameHUD requires a game event bus.');
        this.player = player;
        this.target = target;
        this.canvas = canvas;
        this.context = canvas.getContext('2d');
        if (!this.context) throw new Error('Could not create a 2D context for the game HUD.');
        this.width = 0;
        this.height = 0;
        this.pixelRatio = 1;
        this.pendingAssets = new Set(['player', 'weapon', 'enemy']);
        this.assetErrors = new Map();
        this.interactionPrompt = null;
        this.interactionMessage = '';
        this.interactionMessageRemaining = 0;
        this.unsubscribeEvents = [
            events.on(GameEvents.INTERACTION_TARGET_CHANGED, ({ interactable }) => {
                this.interactionPrompt = interactable?.prompt ?? null;
                this.draw();
            }),
            events.on(GameEvents.INTERACTION_COMPLETED, ({ result }) => {
                if (typeof result !== 'string') return;
                this.interactionMessage = result;
                this.interactionMessageRemaining = 2.5;
                this.draw();
            })
        ];
    }

    resize(width, height, pixelRatio = 1) {
        this.width = Math.max(1, width);
        this.height = Math.max(1, height);
        this.pixelRatio = Math.min(2, Math.max(1, pixelRatio || 1));
        this.canvas.width = Math.round(this.width * this.pixelRatio);
        this.canvas.height = Math.round(this.height * this.pixelRatio);
        this.draw();
    }

    setWeaponLoading() {
        this.pendingAssets.add('weapon');
        this.draw();
    }

    setWeaponReady() {
        this.setAssetReady('weapon');
    }

    setWeaponError(error) {
        this.setAssetError('weapon', `武器 Sword.fbx 加载失败：${error.message}`);
    }

    setRigLoading(rigId) {
        this.pendingAssets.add('player');
        this.draw();
    }

    setRigReady() {
        this.setAssetReady('player');
    }

    setRigError(rigId, error) {
        this.setAssetError('player', `角色 ${rigId} 加载失败：${error.message}`);
    }

    setAssetReady(asset) {
        this.pendingAssets.delete(asset);
        this.assetErrors.delete(asset);
        this.draw();
    }

    setAssetError(asset, message) {
        this.pendingAssets.delete(asset);
        this.assetErrors.set(asset, message);
        this.draw();
    }

    update(deltaTime) {
        this.interactionMessageRemaining = Math.max(
            0,
            this.interactionMessageRemaining - deltaTime
        );
        if (this.interactionMessageRemaining === 0) this.interactionMessage = '';
        if (this.pendingAssets.has('enemy')) {
            if (this.target.loaded) {
                this.setAssetReady('enemy');
            } else if (this.target.loadError) {
                this.setAssetError('enemy', `训练目标加载失败：${this.target.loadError}`);
            }
        }
        this.draw();
    }

    draw() {
        const context = this.context;
        if (!context || !this.width || !this.height) return;

        context.setTransform(this.pixelRatio, 0, 0, this.pixelRatio, 0, 0);
        context.clearRect(0, 0, this.width, this.height);
        this.drawLocation();
        this.drawTarget();
        this.drawCrosshair();
        this.drawInteractionPrompt();
        this.drawControls();
        this.drawAssetStatus();
    }

    drawLocation() {
        const context = this.context;
        const margin = this.width <= 680 ? 14 : 26;
        const x = margin;
        const y = margin;
        roundedRect(context, x, y, 168, 54, 12, COLORS.panel, COLORS.line);
        roundedRect(context, x + 9, y + 10, 34, 34, 9, COLORS.accent);

        context.textAlign = 'center';
        context.textBaseline = 'middle';
        context.fillStyle = '#17191b';
        context.font = '850 11px system-ui, sans-serif';
        context.fillText('DN', x + 26, y + 27);

        context.textAlign = 'left';
        context.fillStyle = COLORS.accent;
        context.font = '9px ui-monospace, monospace';
        context.fillText('TRAINING GROUNDS', x + 53, y + 20);
        context.fillStyle = COLORS.text;
        context.font = '700 13px system-ui, sans-serif';
        context.fillText('训练场', x + 53, y + 38);
    }

    drawTarget() {
        const { player, target, context } = this;
        if (!target.loaded || !target.actor.visible || target.loadError) return;
        const dx = player.position.x - target.actor.position.x;
        const dz = player.position.z - target.actor.position.z;
        if (Math.hypot(dx, dz) > 12) return;

        const margin = this.width <= 680 ? 14 : 26;
        const width = this.width <= 420 ? 178 : this.width <= 680 ? 210 : 250;
        const height = 96;
        const x = this.width - margin - width;
        const y = margin;
        roundedRect(context, x, y, width, height, 12, COLORS.panel, COLORS.line);

        context.textAlign = 'left';
        context.textBaseline = 'alphabetic';
        context.fillStyle = COLORS.text;
        context.font = '700 12px system-ui, sans-serif';
        context.fillText('训练目标', x + 15, y + 25);
        context.fillStyle = COLORS.muted;
        context.font = '9px ui-monospace, monospace';
        context.fillText('TRAINING TARGET', x + 15, y + 42);
        context.textAlign = 'right';
        context.fillStyle = target.damage.isDestroyed ? '#aaa' : COLORS.accent;
        context.fillText(target.damage.isDestroyed ? '已击败' : '练习中', x + width - 15, y + 25);

        const maxHealth = Math.max(1, target.damage.maxHealth);
        const health = Math.max(0, target.damage.health);
        context.textAlign = 'left';
        context.fillStyle = COLORS.muted;
        context.font = '10px system-ui, sans-serif';
        context.fillText('生命值', x + 15, y + 66);
        context.textAlign = 'right';
        context.fillStyle = COLORS.text;
        context.font = '10px ui-monospace, monospace';
        context.fillText(`${health} / ${target.damage.maxHealth}`, x + width - 15, y + 66);

        const barX = x + 15;
        const barY = y + 78;
        const barWidth = width - 30;
        roundedRect(context, barX, barY, barWidth, 5, 3, 'rgba(255,255,255,0.13)');
        roundedRect(
            context,
            barX,
            barY,
            barWidth * Math.min(1, health / maxHealth),
            5,
            3,
            target.damage.isDestroyed ? '#888' : '#e97558'
        );
    }

    drawCrosshair() {
        const context = this.context;
        context.beginPath();
        context.arc(this.width / 2, this.height / 2, 3, 0, Math.PI * 2);
        context.strokeStyle = 'rgba(255,255,255,0.82)';
        context.lineWidth = 1;
        context.stroke();
    }

    drawInteractionPrompt() {
        const isMessage = Boolean(this.interactionMessage);
        const text = this.interactionMessage || this.interactionPrompt;
        if (!text) return;

        const context = this.context;
        context.font = '600 12px system-ui, sans-serif';
        const width = Math.min(this.width - 32, Math.max(180, context.measureText(text).width + 62));
        const height = 45;
        const x = (this.width - width) / 2;
        const y = this.height / 2 + 28;
        roundedRect(context, x, y, width, height, 9, COLORS.panel, COLORS.line);
        roundedRect(
            context,
            x + 9,
            y + 9,
            27,
            27,
            6,
            isMessage ? 'rgba(110,205,158,0.1)' : 'rgba(231,180,91,0.1)',
            isMessage ? 'rgba(110,205,158,0.45)' : 'rgba(231,180,91,0.6)'
        );
        context.textAlign = 'center';
        context.textBaseline = 'middle';
        context.fillStyle = isMessage ? '#8fe0b0' : COLORS.accent;
        context.font = '11px ui-monospace, monospace';
        context.fillText(isMessage ? '✓' : 'E', x + 22.5, y + 22.5);
        context.textAlign = 'left';
        context.fillStyle = COLORS.text;
        context.font = '600 12px system-ui, sans-serif';
        context.fillText(text, x + 46, y + 23, width - 56);
    }

    drawControls() {
        const context = this.context;
        const margin = this.width <= 680 ? 14 : 26;
        const panelWidth = Math.min(800, this.width - margin * 2);
        const fontSize = this.width <= 420 ? 9 : 10;
        const padding = 11;
        const separator = '  ·  ';
        const items = [
            'WASD 移动',
            '鼠标视角',
            '点击锁定',
            '滚轮缩放',
            'Esc 释放',
            'Shift 冲刺',
            'Space 跳跃',
            '左键攻击',
            'E 交互'
        ];
        context.font = `${fontSize}px system-ui, sans-serif`;
        const lines = wrapItems(context, items, panelWidth - padding * 2, separator);
        const lineHeight = 16;
        const panelHeight = padding * 2 + lines.length * lineHeight;
        const x = margin;
        const y = this.height - margin - panelHeight;
        roundedRect(context, x, y, panelWidth, panelHeight, 10, COLORS.panel, COLORS.line);

        context.textAlign = 'left';
        context.textBaseline = 'middle';
        context.fillStyle = '#deddd7';
        context.font = `${fontSize}px system-ui, sans-serif`;
        lines.forEach((line, index) => {
            context.fillText(line, x + padding, y + padding + lineHeight * (index + 0.5));
        });
    }

    drawAssetStatus() {
        const context = this.context;
        const smallScreen = this.width <= 680;
        let nextY = smallScreen ? 72 : 24;

        if (this.pendingAssets.size) {
            const labels = {
                player: '角色',
                weapon: '武器',
                enemy: '训练目标'
            };
            const pending = [...this.pendingAssets].map((asset) => labels[asset]);
            const text = `正在载入${pending.join('、')}…`;
            context.font = '11px system-ui, sans-serif';
            const width = Math.min(this.width - 32, context.measureText(text).width + 28);
            const x = (this.width - width) / 2;
            roundedRect(context, x, nextY, width, 34, 17, COLORS.panel, COLORS.line);
            context.textAlign = 'center';
            context.textBaseline = 'middle';
            context.fillStyle = COLORS.text;
            context.fillText(text, this.width / 2, nextY + 17);
            nextY += 42;
        }

        if (!this.assetErrors.size) return;
        const text = [...this.assetErrors.values()].join('；');
        const maxWidth = Math.min(560, this.width - 32);
        context.font = '11px system-ui, sans-serif';
        const lines = wrapText(context, text, maxWidth - 24);
        const height = 16 + lines.length * 16;
        const x = (this.width - maxWidth) / 2;
        roundedRect(
            context,
            x,
            nextY,
            maxWidth,
            height,
            8,
            'rgba(54, 25, 23, 0.92)',
            'rgba(229, 101, 88, 0.55)'
        );
        context.textAlign = 'left';
        context.textBaseline = 'middle';
        context.fillStyle = COLORS.danger;
        lines.forEach((line, index) => {
            context.fillText(line, x + 12, nextY + 8 + 16 * (index + 0.5));
        });
    }

    dispose() {
        for (const unsubscribe of this.unsubscribeEvents) unsubscribe();
        this.unsubscribeEvents = [];
        this.context.clearRect(0, 0, this.canvas.width, this.canvas.height);
    }
}
