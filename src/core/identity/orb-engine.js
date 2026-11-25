/**
 * Carbon Core Iridescent Liquid-Crystal Emblem Engine
 * Renders Carbon's exact visual identity (smoked obsidian disc + beveled chromatic
 * chrome ring + twin reactive glass pill capsules "||") in WebGL with 2D fallback.
 */
(function (global) {
  'use strict';

  const STATE_PROFILES = {
    idle:      { speed: 0.42, pulse: 0.18, glow: 0.78, sweep: 0.65 },
    listening: { speed: 1.15, pulse: 1.00, glow: 1.15, sweep: 1.00 },
    thinking:  { speed: 2.05, pulse: 0.62, glow: 1.05, sweep: 1.15 },
    tool:      { speed: 2.35, pulse: 0.75, glow: 1.12, sweep: 1.25 },
    speaking:  { speed: 1.55, pulse: 1.15, glow: 1.22, sweep: 1.08 },
  };

  const VERTEX_SRC = `
    attribute vec2 a_pos;
    varying vec2 v_uv;
    void main() {
      v_uv = a_pos;
      gl_Position = vec4(a_pos, 0.0, 1.0);
    }
  `;

  const FRAGMENT_SRC = `
    precision highp float;
    varying vec2 v_uv;

    uniform float u_time;
    uniform float u_energy;
    uniform float u_glow;
    uniform float u_sweep;
    uniform float u_pulse;
    uniform float u_aspect;
    uniform float u_radius;
    uniform float u_chromaKey;
    uniform float u_mode; // 0 idle, 1 listening, 2 thinking/tool, 3 speaking

    // Signed distance to a rounded vertical capsule centered at c with half-height hh and radius rad
    float sdCapsule(vec2 p, vec2 c, float hh, float rad) {
      vec2 q = p - c;
      q.y -= clamp(q.y, -hh, hh);
      return length(q) - rad;
    }

    // Prismatic chromatic chrome palette from Carbon emblem:
    // pure white core + cool icy sapphire + warm amber-gold caustic dispersion
    vec3 prismColor(float angle, float spin, float energy) {
      vec3 cSapphire = vec3(0.45, 0.72, 1.00);
      vec3 cIce      = vec3(0.84, 0.92, 1.00);
      vec3 cAmber    = vec3(1.00, 0.78, 0.45);
      vec3 cWhite    = vec3(1.00, 0.99, 0.97);

      float s1 = 0.5 + 0.5 * cos(angle - spin);
      float s2 = 0.5 + 0.5 * cos(angle * 2.0 + spin * 1.35 + 1.1);
      float goldBand = smoothstep(0.45, 0.95, 0.5 + 0.5 * sin(angle - spin * 0.7 + 2.2));
      float hotSpot  = pow(max(0.0, cos(angle - spin)), 4.0) + pow(max(0.0, cos(angle - spin + 3.14159)), 6.0) * 0.65;

      vec3 col = mix(cSapphire, cIce, s2);
      col = mix(col, cAmber, goldBand * (0.58 + 0.25 * energy));
      col = mix(col, cWhite, clamp(hotSpot * (0.62 + 0.35 * u_sweep) + s1 * 0.2, 0.0, 1.0));
      return col;
    }

    void main() {
      vec2 p = (u_aspect >= 1.0)
        ? vec2(v_uv.x * u_aspect, v_uv.y)
        : vec2(v_uv.x, v_uv.y / max(0.01, u_aspect));

      float R = clamp(u_radius, 0.45, 0.88);
      float r = length(p);
      float angle = atan(p.y, p.x);

      // Ring geometry
      float ringHalfW = R * 0.056;
      float dRing = abs(r - R);

      // Twin vertical glass pill capsules ("||") scaling dynamically with voice energy
      float e = clamp(u_energy, 0.0, 1.4);
      float phaseA = sin(u_time * 7.2) * 0.5 + 0.5;
      float phaseB = sin(u_time * 7.2 + 1.55) * 0.5 + 0.5;

      float voiceLift = (u_mode > 0.5 && u_mode < 1.5)
        ? (0.04 + e * 0.34)
        : (u_mode >= 2.5)
          ? (0.06 + e * 0.26)
          : (u_mode >= 1.5)
            ? 0.07
            : 0.015;

      float baseH = R * 0.145;
      float hL = baseH + R * voiceLift * (0.55 + 0.45 * phaseA);
      float hR = baseH + R * voiceLift * (0.55 + 0.45 * phaseB);

      float pillRad = R * 0.088;
      float pillSep = R * 0.195;

      float dL = sdCapsule(p, vec2(-pillSep, 0.0), hL, pillRad);
      float dR = sdCapsule(p, vec2( pillSep, 0.0), hR, pillRad);
      float dPills = min(dL, dR);

      // Smoked obsidian interior disc (#080a0f)
      vec3 obsidianDisc = vec3(0.036, 0.043, 0.058) + vec3(0.012, 0.016, 0.024) * smoothstep(R, 0.0, r);

      // 3D cylindrical glass bevel profile for outer ring
      float ringBody = 1.0 - smoothstep(ringHalfW * 0.86, ringHalfW * 1.15, dRing);
      float ringNormZ = sqrt(max(0.0, 1.0 - min(pow(dRing / max(0.001, ringHalfW), 2.0), 1.0)));
      float ringSpecular = mix(0.45, 1.28, pow(ringNormZ, 1.65));
      float ringRim = 1.0 - ringNormZ;

      float spin = u_time * 0.85;
      vec3 ringCol = prismColor(angle, spin, e) * ringSpecular;
      // Sharp internal metallic highlight crest inside the glass tube
      ringCol += vec3(0.98, 0.99, 1.0) * exp(-abs(dRing - ringHalfW * 0.22) * 190.0) * 0.55;
      ringCol *= (0.78 + 0.42 * u_glow + e * 0.38);

      // Soft optical halo bloom hugging the crystal ring
      float ringBloom = exp(-dRing * (22.0 - e * 6.0)) * (0.34 * u_glow + e * 0.28);
      vec3 bloomCol = prismColor(angle, spin, e) * ringBloom * 0.65;

      // 3D glass bevel profile for the twin center capsules ("||")
      float pillEdgeW = pillRad;
      float insidePills = 1.0 - smoothstep(-0.008, 0.008, dPills);
      float pillDepth = clamp(-dPills / pillEdgeW, 0.0, 1.0);
      float pillNormZ = sqrt(max(0.0, 1.0 - pow(1.0 - pillDepth, 2.0)));
      float pillAngle = atan(p.y, p.x * 0.65) + 0.6;
      vec3 pillGrad = prismColor(pillAngle - p.x * 1.8, spin * 1.1, e);
      // Glossy top-to-bottom liquid crystal shading inside each capsule
      float innerCore = smoothstep(0.05, 0.85, pillNormZ);
      vec3 pillCol = mix(pillGrad * 0.72, vec3(0.95, 0.98, 1.0), innerCore * 0.68);
      // Warm amber catch-light along bottom edge of pills like the emblem
      float amberCatch = smoothstep(-R * 0.25, -R * 0.02, -p.y) * (1.0 - innerCore);
      pillCol = mix(pillCol, vec3(1.0, 0.79, 0.46), amberCatch * 0.55);
      pillCol *= (0.85 + 0.32 * u_glow + e * 0.45);

      // Outer capsule glow
      float pillGlow = exp(-max(0.0, dPills) * (24.0 - e * 7.0)) * (0.28 * u_glow + e * 0.34);

      // Compose glass disc + crystal ring + twin capsules
      float discMask = 1.0 - smoothstep(R - ringHalfW * 0.4, R + ringHalfW * 0.5, r);
      vec3 finalCol = obsidianDisc * discMask;
      finalCol += bloomCol * (0.45 + 0.55 * discMask);
      finalCol += prismColor(angle, spin, e) * pillGlow * 0.75 * discMask;
      finalCol = mix(finalCol, pillCol, insidePills);
      finalCol = mix(finalCol, ringCol, ringBody);

      float outAlpha = clamp(
        discMask * 0.98 + ringBody + ringBloom * 0.85,
        0.0,
        1.0
      );

      // When Win32 TransparencyKey chroma (#010203) is enabled for Voice Orb,
      // anything cleanly outside the outer bloom edge becomes exact #010203 (invisible on screen).
      if (u_chromaKey > 0.5) {
        float vis = max(discMask, max(ringBody, ringBloom * 0.6));
        float hardMask = smoothstep(0.06, 0.24, vis);
        vec3 chroma = vec3(1.0 / 255.0, 2.0 / 255.0, 3.0 / 255.0);
        // Clamp interior pixels comfortably above chroma key color
        vec3 safeInside = max(finalCol, vec3(0.032, 0.038, 0.052));
        finalCol = mix(chroma, safeInside, hardMask);
        outAlpha = 1.0;
      }

      gl_FragColor = vec4(finalCol, outAlpha);
    }
  `;

  function compileShader(gl, type, src) {
    const sh = gl.createShader(type);
    if (!sh) return null;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      gl.deleteShader(sh);
      return null;
    }
    return sh;
  }

  class CarbonOrbRenderer {
    constructor(canvas, options) {
      this.canvas = canvas;
      this.options = options || {};
      this.state = 'idle';
      this.targetEnergy = 0;
      this.energy = 0;
      this.curSpeed = STATE_PROFILES.idle.speed;
      this.curPulse = STATE_PROFILES.idle.pulse;
      this.curGlow = STATE_PROFILES.idle.glow;
      this.curSweep = STATE_PROFILES.idle.sweep;
      this.simTime = Math.random() * 6.0;
      this.lastTs = performance.now();
      this.rafId = 0;
      this.disposed = false;

      this.gl = null;
      this.ctx2d = null;
      this._initContext();
      this.resize();
      this._loop = this._loop.bind(this);
      this.rafId = requestAnimationFrame(this._loop);
    }

    _initContext() {
      const opts = { alpha: true, antialias: true, premultipliedAlpha: false };
      const gl = this.canvas.getContext('webgl', opts) || this.canvas.getContext('experimental-webgl', opts);
      if (gl) {
        const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SRC);
        const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SRC);
        if (vs && fs) {
          const prog = gl.createProgram();
          gl.attachShader(prog, vs);
          gl.attachShader(prog, fs);
          gl.linkProgram(prog);
          if (gl.getProgramParameter(prog, gl.LINK_STATUS)) {
            this.gl = gl;
            this.program = prog;
            const buf = gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, buf);
            gl.bufferData(
              gl.ARRAY_BUFFER,
              new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
              gl.STATIC_DRAW
            );
            const loc = gl.getAttribLocation(prog, 'a_pos');
            gl.enableVertexAttribArray(loc);
            gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
            this.uniforms = {
              time: gl.getUniformLocation(prog, 'u_time'),
              energy: gl.getUniformLocation(prog, 'u_energy'),
              glow: gl.getUniformLocation(prog, 'u_glow'),
              sweep: gl.getUniformLocation(prog, 'u_sweep'),
              pulse: gl.getUniformLocation(prog, 'u_pulse'),
              aspect: gl.getUniformLocation(prog, 'u_aspect'),
              radius: gl.getUniformLocation(prog, 'u_radius'),
              chromaKey: gl.getUniformLocation(prog, 'u_chromaKey'),
              mode: gl.getUniformLocation(prog, 'u_mode'),
            };
            return;
          }
        }
      }
      this.ctx2d = this.canvas.getContext('2d');
    }

    resize() {
      const rect = this.canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(2, Math.round((rect.width || this.canvas.width || 120) * dpr));
      const h = Math.max(2, Math.round((rect.height || this.canvas.height || 120) * dpr));
      if (this.canvas.width !== w || this.canvas.height !== h) {
        this.canvas.width = w;
        this.canvas.height = h;
      }
      if (this.gl) {
        this.gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      }
    }

    setState(nextState) {
      if (STATE_PROFILES[nextState]) {
        this.state = nextState;
      }
    }

    setEnergy(val) {
      const num = Number(val);
      this.targetEnergy = Number.isFinite(num) ? Math.max(0, Math.min(1.4, num)) : 0;
    }

    _modeFloat() {
      if (this.state === 'listening') return 1.0;
      if (this.state === 'thinking' || this.state === 'tool') return 2.0;
      if (this.state === 'speaking') return 3.0;
      return 0.0;
    }

    _loop(now) {
      if (this.disposed) return;
      const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTs) / 1000));
      this.lastTs = now;

      const prof = STATE_PROFILES[this.state] || STATE_PROFILES.idle;
      const ease = 1 - Math.exp(-dt * 8.0);
      this.energy += (this.targetEnergy - this.energy) * Math.min(1, dt * 18);
      this.curSpeed += (prof.speed + this.energy * 1.15 - this.curSpeed) * ease;
      this.curPulse += (prof.pulse - this.curPulse) * ease;
      this.curGlow += (prof.glow - this.curGlow) * ease;
      this.curSweep += (prof.sweep - this.curSweep) * ease;
      this.simTime += dt * this.curSpeed;

      if (this.gl) {
        this._renderGL();
      } else if (this.ctx2d) {
        this._render2D();
      }

      this.rafId = requestAnimationFrame(this._loop);
    }

    _renderGL() {
      const gl = this.gl;
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(this.program);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.uniform1f(this.uniforms.time, this.simTime);
      gl.uniform1f(this.uniforms.energy, this.energy);
      gl.uniform1f(this.uniforms.glow, this.curGlow);
      gl.uniform1f(this.uniforms.sweep, this.curSweep);
      gl.uniform1f(this.uniforms.pulse, this.curPulse);
      gl.uniform1f(this.uniforms.aspect, this.canvas.width / Math.max(1, this.canvas.height));
      gl.uniform1f(this.uniforms.radius, Number(this.options.radius) || 0.72);
      gl.uniform1f(this.uniforms.chromaKey, this.options.transparentChroma ? 1.0 : 0.0);
      gl.uniform1f(this.uniforms.mode, this._modeFloat());
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    }

    _render2D() {
      const ctx = this.ctx2d;
      const w = this.canvas.width;
      const h = this.canvas.height;
      const cx = w * 0.5;
      const cy = h * 0.5;
      const R = Math.min(w, h) * ((Number(this.options.radius) || 0.72) * 0.48);

      ctx.clearRect(0, 0, w, h);
      if (this.options.transparentChroma) {
        ctx.fillStyle = '#010203';
        ctx.fillRect(0, 0, w, h);
      }

      // Smoked obsidian circle
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.fillStyle = '#090b10';
      ctx.fill();

      // Prismatic outer ring
      const ringGrad = ctx.createLinearGradient(cx - R, cy + R * 0.6, cx + R, cy - R * 0.6);
      ringGrad.addColorStop(0, '#ffd28a');
      ringGrad.addColorStop(0.35, '#ffffff');
      ringGrad.addColorStop(0.7, '#93c5fd');
      ringGrad.addColorStop(1, '#ffffff');
      ctx.lineWidth = Math.max(2, R * 0.11);
      ctx.strokeStyle = ringGrad;
      ctx.stroke();

      // Twin capsules
      const lift = 1 + this.energy * 1.1;
      const pillW = Math.max(3, R * 0.17);
      const pillH = Math.min(R * 0.95, R * 0.42 * lift);
      const sep = R * 0.21;
      for (const side of [-1, 1]) {
        const px = cx + side * sep - pillW * 0.5;
        const py = cy - pillH * 0.5;
        ctx.beginPath();
        ctx.roundRect(px, py, pillW, pillH, pillW * 0.5);
        ctx.fillStyle = ringGrad;
        ctx.fill();
      }
    }

    dispose() {
      this.disposed = true;
      if (this.rafId) cancelAnimationFrame(this.rafId);
    }
  }

  global.CarbonOrbRenderer = CarbonOrbRenderer;
})(window);
