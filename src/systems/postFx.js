import * as THREE from 'three';

/**
 * Post-traitement maison (sans dépendance) : rendu dans une texture HDR puis un seul passage plein écran :
 * flou "maquette" (tilt-shift) haut/bas, halo lumineux (bloom léger), étalonnage chaud/froid, saturation, vignette.
 * Direction artistique : cosy, pastel, façon diorama Wind Waker.
 */
const FRAG = `
precision highp float;
uniform sampler2D tDiffuse; uniform vec2 uPx; uniform float uTime;
varying vec2 vUv;
vec3 tap(vec2 uv){ return texture2D(tDiffuse, uv).rgb; }
void main(){
  vec2 uv = vUv;
  // Tilt-shift : le flou grandit vers le haut et le bas de l'écran (zone nette autour du bateau).
  float edge = smoothstep(.22, .62, abs(uv.y - .46));
  vec2 r = uPx * (.65 + edge * 1.0);
  vec3 c = tap(uv) * .64;
  c += (tap(uv + vec2(r.x, 0.)) + tap(uv - vec2(r.x, 0.)) + tap(uv + vec2(0., r.y)) + tap(uv - vec2(0., r.y))) * .06;
  c += (tap(uv + r) + tap(uv - r) + tap(uv + vec2(r.x, -r.y)) + tap(uv + vec2(-r.x, r.y))) * .025;
  // Halo : les hautes lumières (écume, lave, soleil) débordent doucement.
  vec2 b = uPx * 3.0; vec3 g = vec3(0.);
  g += tap(uv + vec2(b.x, 0.)) + tap(uv - vec2(b.x, 0.)) + tap(uv + vec2(0., b.y)) + tap(uv - vec2(0., b.y));
  g += tap(uv + b) + tap(uv - b) + tap(uv + vec2(b.x, -b.y)) + tap(uv + vec2(-b.x, b.y));
  g *= .125; float gl = max(max(g.r, g.g), g.b);
  c += g * smoothstep(.70, 1.18, gl) * .14;
  // Étalonnage : ombres légèrement turquoise, lumières chaudes, saturation et contraste doux.
  float l = dot(c, vec3(.299, .587, .114));
  c = mix(c, c * vec3(.90, 1.02, 1.08), smoothstep(.45, .0, l) * .55);
  c = mix(c, c * vec3(1.08, 1.03, .92), smoothstep(.45, 1.0, l) * .5);
  c = mix(vec3(l), c, 1.16);
  c = (c - .5) * 1.04 + .5;
  // Vignette douce.
  vec2 d = uv - .5; c *= 1.0 - dot(d, d) * .55;
  gl_FragColor = vec4(max(c, 0.), 1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class PostFx {
  constructor(renderer) {
    this.renderer = renderer;
    this.target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4, depthBuffer: true });
    this.material = new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: this.target.texture }, uPx: { value: new THREE.Vector2(1 / 400, 1 / 800) }, uTime: { value: 0 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
      fragmentShader: FRAG, depthTest: false, depthWrite: false
    });
    this.scene = new THREE.Scene(); this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const tri = new THREE.BufferGeometry();
    tri.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    tri.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
    this.quad = new THREE.Mesh(tri, this.material); this.quad.frustumCulled = false; this.scene.add(this.quad);
    this.enabled = true;
  }
  setSize(w, h) {
    const px = this.renderer.getPixelRatio();
    this.target.setSize(Math.max(2, Math.floor(w * px)), Math.max(2, Math.floor(h * px)));
    this.material.uniforms.uPx.value.set(1 / this.target.width, 1 / this.target.height);
  }
  render(scene, camera, time) {
    if (!this.enabled) { this.renderer.render(scene, camera); return; }
    this.material.uniforms.uTime.value = time;
    this.renderer.setRenderTarget(this.target); this.renderer.render(scene, camera);
    this.renderer.setRenderTarget(null); this.renderer.render(this.scene, this.camera);
  }
}
