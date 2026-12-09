import * as THREE from 'three';
import { PITCH } from '../sim/constants';

/**
 * The stadium: grass with mown stripes and painted lines, goals with nets, a ring of stands.
 * Built once. All in render space: X = sim y (across), Y = up, Z = -sim x (along the pitch).
 */
export function buildStadium(): THREE.Group {
  const g = new THREE.Group();
  const L = PITCH.halfLength, W = PITCH.halfWidth;
  const margin = 6;

  // grass + lines, painted on one canvas
  const ppm = 16; // canvas pixels per metre
  const gw = (2 * W + 2 * margin), gl = (2 * L + 2 * margin);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(gw * ppm);
  canvas.height = Math.round(gl * ppm);
  const c = canvas.getContext('2d')!;
  // canvas: x right = sim y, y down = -sim x (top of canvas = far goal, sim +x)
  const cx = (y: number) => (y + W + margin) * ppm;
  const cy = (x: number) => (L + margin - x) * ppm;

  c.fillStyle = '#2f7d32';
  c.fillRect(0, 0, canvas.width, canvas.height);
  const stripes = 18;
  for (let i = 0; i < stripes; i++) {
    if (i % 2) continue;
    const x0 = -L + (i * 2 * L) / stripes;
    c.fillStyle = '#358a37';
    c.fillRect(0, cy(x0 + (2 * L) / stripes), canvas.width, ((2 * L) / stripes) * ppm);
  }
  // a little noise so it doesn't look like a snooker table
  const img = c.getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (Math.random() - 0.5) * 10;
    img.data[i] += n; img.data[i + 1] += n; img.data[i + 2] += n;
  }
  c.putImageData(img, 0, 0);

  c.strokeStyle = 'rgba(255,255,255,0.92)';
  c.lineWidth = 0.12 * ppm;
  const rect = (x0: number, y0: number, x1: number, y1: number) => {
    c.strokeRect(cx(Math.min(y0, y1)), cy(Math.max(x0, x1)), Math.abs(y1 - y0) * ppm, Math.abs(x1 - x0) * ppm);
  };
  rect(-L, -W, L, W);
  c.beginPath(); c.moveTo(cx(-W), cy(0)); c.lineTo(cx(W), cy(0)); c.stroke();
  c.beginPath(); c.arc(cx(0), cy(0), PITCH.centreRadius * ppm, 0, Math.PI * 2); c.stroke();
  const dot = (x: number, y: number, r = 0.2) => { c.beginPath(); c.arc(cx(y), cy(x), r * ppm, 0, Math.PI * 2); c.fillStyle = '#fff'; c.fill(); };
  dot(0, 0, 0.25);
  for (const end of [-1, 1]) {
    const gx = end * L;
    rect(gx, -PITCH.penaltyHalfWidth, gx - end * PITCH.penaltyDepth, PITCH.penaltyHalfWidth);
    rect(gx, -PITCH.goalAreaHalfWidth, gx - end * PITCH.goalAreaDepth, PITCH.goalAreaHalfWidth);
    const spot = gx - end * PITCH.penaltySpot;
    dot(spot, 0);
    // the arc at the top of the box: the part of a 9.15 m circle round the spot outside the box
    const edge = PITCH.penaltyDepth - PITCH.penaltySpot;
    const a = Math.acos(edge / PITCH.centreRadius);
    const mid = end > 0 ? Math.PI / 2 : -Math.PI / 2; // canvas angle pointing towards the halfway line
    c.beginPath(); c.arc(cx(0), cy(spot), PITCH.centreRadius * ppm, mid - a, mid + a); c.stroke();
    for (const side of [-1, 1]) {
      const start = end > 0 ? (side > 0 ? Math.PI / 2 : 0) : (side > 0 ? Math.PI : -Math.PI / 2);
      c.beginPath(); c.arc(cx(side * W), cy(gx), 1 * ppm, start, start + Math.PI / 2); c.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  const grass = new THREE.Mesh(
    new THREE.PlaneGeometry(gw, gl),
    new THREE.MeshLambertMaterial({ map: tex }),
  );
  grass.rotation.x = -Math.PI / 2;
  grass.receiveShadow = true;
  g.add(grass);

  // running track / surround
  const surround = new THREE.Mesh(
    new THREE.PlaneGeometry(gw + 30, gl + 30),
    new THREE.MeshLambertMaterial({ color: 0x3b4a3c }),
  );
  surround.rotation.x = -Math.PI / 2;
  surround.position.y = -0.02;
  surround.receiveShadow = true;
  g.add(surround);

  for (const end of [-1, 1] as const) g.add(buildGoal(end));
  g.add(buildStands(gw, gl));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.add(cornerFlag(sx * W, sz * L));
  return g;
}

function buildGoal(end: 1 | -1): THREE.Group {
  const g = new THREE.Group();
  const gw = PITCH.goalHalfWidth, H = PITCH.goalHeight, D = PITCH.goalDepth;
  const z = -end * PITCH.halfLength; // render Z of the goal line
  const back = z - end * D;
  const white = new THREE.MeshLambertMaterial({ color: 0xffffff });
  const r = 0.07;

  const post = (x: number) => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, H, 10), white);
    m.position.set(x, H / 2, z);
    m.castShadow = true;
    g.add(m);
  };
  post(-gw); post(gw);
  const bar = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 2 * gw + 2 * r, 10), white);
  bar.rotation.z = Math.PI / 2;
  bar.position.set(0, H, z);
  bar.castShadow = true;
  g.add(bar);

  // the net: a grid of lines over the back, sides and roof
  const pts: number[] = [];
  const line = (a: number[], b: number[]) => pts.push(...a, ...b);
  const step = 0.25;
  for (let x = -gw; x <= gw + 1e-6; x += step) {
    line([x, H, z], [x, H * 0.9, back]);   // roof, sloping down a touch
    line([x, H * 0.9, back], [x, 0, back]); // back
  }
  for (let y = 0; y <= H + 1e-6; y += step) {
    const yb = Math.min(y, H * 0.9);
    line([-gw, yb, back], [gw, yb, back]);
    line([-gw, y, z], [-gw, yb, back]);
    line([gw, y, z], [gw, yb, back]);
  }
  for (let t = 0; t <= 1 + 1e-6; t += step / D) {
    const zz = z + (back - z) * t, hh = H + (H * 0.9 - H) * t;
    line([-gw, hh, zz], [gw, hh, zz]);
    line([-gw, 0, zz], [-gw, hh, zz]);
    line([gw, 0, zz], [gw, hh, zz]);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  g.add(new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0xdddddd, transparent: true, opacity: 0.55 })));
  return g;
}

function cornerFlag(x: number, z: number): THREE.Group {
  const g = new THREE.Group();
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.5, 6), new THREE.MeshLambertMaterial({ color: 0xffffff }));
  pole.position.y = 0.75;
  pole.castShadow = true;
  g.add(pole);
  const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 0.3), new THREE.MeshLambertMaterial({ color: 0xff3d7f, side: THREE.DoubleSide }));
  flag.position.set(0.2, 1.35, 0);
  g.add(flag);
  g.position.set(x, 0, z);
  return g;
}

/** Four banks of seats full of a suspiciously cheerful crowd. */
function buildStands(gw: number, gl: number): THREE.Group {
  const g = new THREE.Group();
  const crowd = document.createElement('canvas');
  crowd.width = 512; crowd.height = 128;
  const c = crowd.getContext('2d')!;
  c.fillStyle = '#20232b';
  c.fillRect(0, 0, 512, 128);
  const colours = ['#e8562a', '#7b3fd1', '#f2f2f2', '#f2c230', '#3ddc84', '#d9d9d9', '#1d1d24', '#ff8fb1'];
  for (let y = 4; y < 128; y += 8) {
    for (let x = 2; x < 512; x += 6) {
      if (Math.random() < 0.15) continue;
      c.fillStyle = colours[Math.floor(Math.random() * colours.length)];
      c.fillRect(x + Math.random() * 2, y + Math.random() * 2, 3, 4);
    }
  }
  const tex = new THREE.CanvasTexture(crowd);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;

  const bank = (length: number, x: number, z: number, rotY: number) => {
    const t = tex.clone();
    t.needsUpdate = true;
    t.repeat.set(length / 30, 1);
    const depth = 14, height = 9;
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(length, Math.hypot(depth, height)),
      new THREE.MeshLambertMaterial({ map: t }),
    );
    // a sloped plane: bottom edge at the pitch side, rising away from it
    m.rotation.x = -Math.atan2(height, depth);
    const holder = new THREE.Group();
    m.position.set(0, height / 2, -depth / 2);
    holder.add(m);
    holder.position.set(x, 0, z);
    holder.rotation.y = rotY;
    g.add(holder);
  };
  const off = 10;
  bank(gl + 20, -(gw / 2 + off), 0, Math.PI / 2);
  bank(gl + 20, gw / 2 + off, 0, -Math.PI / 2);
  bank(gw + 20, 0, -(gl / 2 + off), 0);
  bank(gw + 20, 0, gl / 2 + off, Math.PI);
  return g;
}
