import * as THREE from 'three';
import { BALL, PITCH } from '../sim/constants';
import type { Match } from '../sim/match';
import type { Player } from '../sim/player';
import { buildStadium } from './pitch';

/**
 * Draws a Match with three.js. Read-only: it looks at the simulation, never changes it.
 *
 * Render space: X = sim y (across), Y = up, Z = -sim x. So the camera, sitting at +Z looking down
 * the pitch, sees sim +x as "up the screen" and sim +y as "right".
 *
 * Players are placeholder capsules until BadCharacters' footballers arrive. Everything about how a
 * player looks lives in PlayerFigure, so swapping in a skinned GLB later touches one class.
 */
export const toRender = (x: number, y: number, z = 0) => new THREE.Vector3(y, z, -x);

/** a sim facing angle → three.js rotation.y for a model whose front is +Z */
const yawOf = (facing: number) => Math.atan2(Math.sin(facing), -Math.cos(facing));

const BALL_SCALE = 1.9; // drawn bigger than life: it's tiny from up there

export class MatchView {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(32, 1, 0.5, 600);

  private figures = new Map<Player, PlayerFigure>();
  private ball: THREE.Mesh;
  private ballShadow: THREE.Mesh;
  private marker: THREE.Mesh;
  private camTarget = new THREE.Vector3();
  private camLead = new THREE.Vector3();
  /** 0 = normal, 1 = zoomed out */
  zoomOut = false;
  private zoom = 0;

  constructor(canvas: HTMLCanvasElement, private match: Match) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene.background = new THREE.Color(0x14161c);
    this.scene.fog = new THREE.Fog(0x14161c, 120, 260);

    this.scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x2a3a22, 1.1));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(-30, 60, 25);
    sun.castShadow = true;
    sun.shadow.mapSize.set(4096, 4096);
    const s = sun.shadow.camera;
    s.left = -45; s.right = 45; s.top = 65; s.bottom = -65; s.near = 10; s.far = 160;
    sun.shadow.bias = -0.0005;
    this.scene.add(sun);
    this.scene.add(sun.target);

    this.scene.add(buildStadium());

    for (const team of match.teams) {
      for (const p of team.players) {
        const fig = new PlayerFigure(p);
        this.figures.set(p, fig);
        this.scene.add(fig.root);
      }
    }

    this.ball = new THREE.Mesh(
      new THREE.IcosahedronGeometry(BALL.radius * BALL_SCALE, 1),
      new THREE.MeshLambertMaterial({ map: ballTexture(), flatShading: true }),
    );
    this.ball.castShadow = true;
    this.scene.add(this.ball);

    // a soft blob under the ball, so you can always tell how high it is
    this.ballShadow = new THREE.Mesh(
      new THREE.CircleGeometry(0.22, 16),
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35, depthWrite: false }),
    );
    this.ballShadow.rotation.x = -Math.PI / 2;
    this.scene.add(this.ballShadow);

    // the controlled player's ring
    this.marker = new THREE.Mesh(
      new THREE.RingGeometry(0.55, 0.72, 28),
      new THREE.MeshBasicMaterial({ color: 0xffe14d, transparent: true, opacity: 0.9, depthWrite: false }),
    );
    this.marker.rotation.x = -Math.PI / 2;
    this.marker.position.y = 0.02;
    this.scene.add(this.marker);

    const b = match.ball.pos;
    this.camTarget.copy(toRender(b.x, b.y));
  }

  /** Screen position (CSS px) a little above a player's head. */
  screenAbove(p: Player): { x: number; y: number } {
    const v = toRender(p.pos.x, p.pos.y, 2.3).project(this.camera);
    const el = this.renderer.domElement;
    return { x: (v.x * 0.5 + 0.5) * el.clientWidth, y: (-v.y * 0.5 + 0.5) * el.clientHeight };
  }

  resize(w: number, h: number): void {
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** Draw the current state. `dt` = real seconds since the last frame (for smoothing only). */
  render(dt: number): void {
    const m = this.match;

    for (const fig of this.figures.values()) fig.update(dt, m);

    const b = m.ball;
    this.ball.position.copy(toRender(b.pos.x, b.pos.y, b.pos.z + BALL.radius * BALL_SCALE));
    // roll: spin about the axis perpendicular to travel
    const v = toRender(b.vel.x, b.vel.y);
    const sp = v.length();
    if (sp > 0.05) {
      const axis = new THREE.Vector3(v.z, 0, -v.x).normalize();
      this.ball.rotateOnWorldAxis(axis, (sp * dt) / (BALL.radius * BALL_SCALE));
    }
    this.ballShadow.position.set(b.pos.y, 0.015, -b.pos.x);
    const hk = 1 / (1 + b.pos.z * 0.25);
    this.ballShadow.scale.setScalar(hk);
    (this.ballShadow.material as THREE.MeshBasicMaterial).opacity = 0.4 * hk;

    const ctl = m.teams.find(t => t.human)?.controlled;
    this.marker.visible = !!ctl && (m.phase === 'play' || m.phase === 'restart');
    if (ctl) {
      this.marker.position.x = ctl.pos.y;
      this.marker.position.z = -ctl.pos.x;
      const pulse = 1 + 0.06 * Math.sin(performance.now() / 120);
      this.marker.scale.setScalar(pulse);
    }

    this.updateCamera(dt);
    this.renderer.render(this.scene, this.camera);
  }

  private updateCamera(dt: number): void {
    const b = this.match.ball;
    // look a little ahead of the ball, the way it's going
    const lead = toRender(b.vel.x, b.vel.y).multiplyScalar(0.35);
    lead.clampLength(0, 8);
    this.camLead.lerp(lead, 1 - Math.exp(-2 * dt));
    const want = toRender(b.pos.x, b.pos.y).add(this.camLead);
    // don't wander too far past the touchlines
    want.x = THREE.MathUtils.clamp(want.x, -PITCH.halfWidth + 10, PITCH.halfWidth - 10);
    want.z = THREE.MathUtils.clamp(want.z, -PITCH.halfLength - 2, PITCH.halfLength + 2);
    this.camTarget.lerp(want, 1 - Math.exp(-4 * dt));

    this.zoom += ((this.zoomOut ? 1 : 0) - this.zoom) * (1 - Math.exp(-4 * dt));
    const height = 37 + this.zoom * 38;
    const back = 16 + this.zoom * 12;
    this.camera.position.set(this.camTarget.x, height, this.camTarget.z + back);
    this.camera.lookAt(this.camTarget.x, 0, this.camTarget.z - 2);
  }
}

/**
 * One player's body. A stand-in: shirt capsule, shorts, socks, head. It reads the player's state
 * to pose (lean into a run, lie down on a slide, fly sideways on a dive, jump about after a goal).
 * These poses are exactly what the BadCharacters football clips will replace.
 */
class PlayerFigure {
  readonly root = new THREE.Group();
  private body = new THREE.Group();
  private legL: THREE.Mesh;
  private legR: THREE.Mesh;
  private phase = Math.random() * 10;

  constructor(private p: Player) {
    const kit = p.team.info.kit;
    const shirtColour = p.isKeeper ? kit.keeper : kit.shirt;
    const mat = (c: string) => new THREE.MeshLambertMaterial({ color: c });
    const skins = ['#f1c7a5', '#d9a07a', '#a86b45', '#6e4329', '#e8b48f'];
    const skin = mat(skins[(p.number * 7 + p.team.side * 3) % skins.length]);

    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.24, 0.42, 4, 10), mat(shirtColour));
    torso.position.y = 1.2;
    torso.scale.set(1.15, 1, 0.8);
    const shorts = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.27, 0.3, 10), mat(kit.shorts));
    shorts.position.y = 0.83;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.15, 12, 10), skin);
    head.position.y = 1.72;
    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.155, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), mat(['#2b1d14', '#d8b25a', '#111111', '#7a3b1d'][p.number % 4]));
    hair.position.y = 1.74;
    // a nose, so you can see which way they face from above
    const nose = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 0.08), skin);
    nose.position.set(0, 1.71, 0.15);

    const legGeo = new THREE.CapsuleGeometry(0.085, 0.55, 3, 6);
    legGeo.translate(0, -0.35, 0); // pivot at the hip
    this.legL = new THREE.Mesh(legGeo, mat(kit.socks));
    this.legR = new THREE.Mesh(legGeo, mat(kit.socks));
    this.legL.position.set(-0.12, 0.75, 0);
    this.legR.position.set(0.12, 0.75, 0);

    for (const m of [torso, shorts, head, hair, nose, this.legL, this.legR]) {
      m.castShadow = true;
      this.body.add(m);
    }
    this.body.add(numberSprite(p.number, shirtColour));
    this.root.add(this.body);
  }

  update(dt: number, m: Match): void {
    const p = this.p;
    this.root.position.set(p.pos.y, 0, -p.pos.x);
    this.root.rotation.y = yawOf(p.facing);

    const speed = p.speed;
    this.phase += dt * (4 + speed * 1.6);
    const stride = Math.min(1, speed / 6);

    this.body.rotation.set(0, 0, 0);
    this.body.position.set(0, 0, 0);
    let swing = Math.sin(this.phase) * 0.8 * stride;

    switch (p.state) {
      // lying poses tip the body over at the feet; a point at height h lands at h·cos(angle), so
      // the body only needs lifting by about its own thickness to rest on the grass, not under it
      case 'slide':
        this.body.rotation.x = -1.2;
        this.body.position.y = 0.12;
        swing = 0.9;
        break;
      case 'down':
        this.body.rotation.x = p.isKeeper ? 0 : -1.45;
        this.body.rotation.z = p.isKeeper ? 1.45 : 0;
        this.body.position.y = 0.24;
        swing = 0;
        break;
      case 'dive':
        this.body.rotation.z = 1.35;
        this.body.position.y = 0.45;
        swing = 0.3;
        break;
      case 'celebrate':
        this.body.position.y = Math.abs(Math.sin(this.phase * 0.7)) * 0.45;
        break;
      default:
        this.body.rotation.x = 0.18 * stride;
        this.body.position.y = Math.abs(Math.sin(this.phase)) * 0.06 * stride;
    }
    // kicks: a quick leg swing
    if (p.lastKickTime < 0.25 && p.lastKick !== 'header' && p.lastKick !== 'throw') {
      swing = -1.3 * Math.sin((p.lastKickTime / 0.25) * Math.PI);
      this.legR.rotation.x = swing;
      this.legL.rotation.x = 0.2;
    } else {
      this.legL.rotation.x = swing;
      this.legR.rotation.x = -swing;
    }
    void m;
  }
}

/** The shirt number on the back, as a small flat decal over the shoulders. */
function numberSprite(n: number, shirt: string): THREE.Mesh {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  g.font = 'bold 44px system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const light = parseInt(shirt.slice(1), 16);
  const lum = ((light >> 16) & 255) * 0.3 + ((light >> 8) & 255) * 0.59 + (light & 255) * 0.11;
  g.fillStyle = lum > 150 ? '#111' : '#fff';
  g.fillText(String(n), 32, 34);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(0.34, 0.34), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }));
  m.rotation.x = -Math.PI / 2;
  m.rotation.z = Math.PI; // readable from behind/above
  m.position.set(0, 1.5, -0.04);
  return m;
}

/** White ball with dark patches. */
function ballTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, 128, 64);
  g.fillStyle = '#1b1b1b';
  for (const [x, y] of [[16, 16], [56, 12], [96, 18], [36, 44], [76, 48], [116, 44]]) {
    g.beginPath();
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      g.lineTo(x + Math.cos(a) * 9, y + Math.sin(a) * 9);
    }
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
