// First person: the camera in the driver's or the pilot's seat (controls/cabins.ts says where the eyes are). It sits
// in the vehicle and leans with it; a drag looks round (the picture follows the hand), as does a controller's right
// stick, and once that rests it looks ahead again, if the vehicle is moving.
import * as THREE from 'three';
import { clamp, smoothstep } from '../util';
import type { Cabin } from './cabins';
import { ViewDrag } from './drag';
import type { Input } from './input';

const IDLE = 1.5;
const Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);
// three.js cameras look down their -z; the vehicles' forward is +x
export const FORWARD = new THREE.Quaternion().setFromAxisAngle(Y, -Math.PI / 2);

// where a vehicle's cabin is: its place with the kerbs' jolts taken out, and how it lies
export class Frame {
  readonly pos = new THREE.Vector3();
  readonly quat = new THREE.Quaternion();
  private set = false;

  follow(dt: number, pos: THREE.Vector3, quat: THREE.Quaternion, smooth = 0) {
    const y = this.pos.y, gap = pos.y - y;
    this.pos.copy(pos);
    if (smooth && this.set && Math.abs(gap) < 1.5) this.pos.y = y + gap * (1 - Math.exp(-dt * smooth));
    this.quat.copy(quat);
    this.set = true;
  }

  reset() { this.set = false; }
}

export class Seat {
  yaw = 0;       // looking to the right of straight ahead, and up
  pitch = 0;
  on = false;
  private idle = IDLE;
  private readonly drag: ViewDrag;
  private readonly q = new THREE.Quaternion();

  constructor(dom: HTMLElement, private readonly input: Input) {
    this.drag = new ViewDrag(dom, () => this.on, (dx, dy) => this.look(-dx, dy / 0.7));
  }

  active(on: boolean) {
    if (on === this.on) return;
    this.on = on;
    this.yaw = this.pitch = 0;
    this.idle = IDLE;
    this.drag.drop();
  }

  private look(right: number, up: number) {
    this.yaw = clamp(this.yaw + right, -2.7, 2.7);
    this.pitch = clamp(this.pitch + up, -1.1, 1.2);
    this.idle = 0;
  }

  // stick: the right stick looks round (flying the drone or in a headset it has other work)
  update(dt: number, camera: THREE.PerspectiveCamera, frame: Frame, cabin: Cabin, speed: number, fov: number, stick = true) {
    const pad = this.input.pad;
    if (stick && (pad.rx || pad.ry)) this.look(pad.rx * Math.abs(pad.rx) * 3.2 * dt, -pad.ry * Math.abs(pad.ry) * 2 * dt);
    if (this.drag.active) this.idle = 0;
    this.idle += dt;
    if (this.idle > IDLE && speed > 2) {
      const e = 1 - Math.exp(-dt * 4 * smoothstep(IDLE, IDLE + 0.5, this.idle));
      this.yaw -= this.yaw * e; this.pitch -= this.pitch * e;
    }
    camera.position.copy(cabin.eye).applyQuaternion(frame.quat).add(frame.pos);
    camera.quaternion.copy(frame.quat).multiply(this.q.setFromAxisAngle(Y, -this.yaw)).multiply(this.q.setFromAxisAngle(Z, this.pitch + cabin.tip)).multiply(FORWARD);
    if (Math.abs(camera.fov - fov) > 0.01 || camera.near !== NEAR) { camera.fov = fov; camera.near = NEAR; camera.updateProjectionMatrix(); }
  }
}

// the picture's near edge: in the seat the wheel is at arm's length; outside, the depth buffer is better spent far away
export const NEAR = 0.12, FAR_NEAR = 0.3;
export function outside(camera: THREE.PerspectiveCamera) {
  if (camera.near !== FAR_NEAR) { camera.near = FAR_NEAR; camera.updateProjectionMatrix(); }
}
