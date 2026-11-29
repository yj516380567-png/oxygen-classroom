import { CanvasTexture, NoColorSpace, RepeatWrapping, SRGBColorSpace } from "three";

function paintedTexture(
  width: number,
  height: number,
  draw: (context: CanvasRenderingContext2D) => void,
  linear = false,
) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Scene textures are unavailable");
  draw(context);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = linear ? NoColorSpace : SRGBColorSpace;
  return texture;
}

function grainRandom(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

/** Sunlit pale Scandinavian birch-oak floorboards matching the approved Oxygen Classroom render! */
export function oakGrain() {
  const texture = paintedTexture(512, 256, (ctx) => {
    const grad = ctx.createLinearGradient(0, 0, 512, 256);
    grad.addColorStop(0, "#efe6d7");
    grad.addColorStop(0.48, "#e6dac6");
    grad.addColorStop(1, "#ece2d1");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 256);
    const random = grainRandom(96);
    // Subtle organic wood cathedral rings & fine pale ash fibers
    for (let line = 0; line < 260; line++) {
      const y = random() * 256;
      const x = random() * 400;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.bezierCurveTo(
        x + 54,
        y - 2.6 + random() * 5.2,
        x + 114,
        y - 2.6 + random() * 5.2,
        x + 50 + random() * 175,
        y + random() * 2.8,
      );
      ctx.strokeStyle =
        line % 5 === 0
          ? "rgba(148, 128, 102, 0.22)"
          : line % 3 === 0
            ? "rgba(168, 149, 124, 0.14)"
            : "rgba(255, 250, 240, 0.16)";
      ctx.lineWidth = 0.4 + random() * 0.95;
      ctx.stroke();
    }
    for (let pore = 0; pore < 750; pore++) {
      ctx.fillStyle = "rgba(136, 118, 94, 0.09)";
      ctx.fillRect(random() * 512, random() * 256, 2.5 + random() * 7, 0.75);
    }
  });
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  return texture;
}

/** Warm sunlit toasted-oak herringbone parquet for the glazed Archive Gallery interior (harmonized with Direction A!). */
export function walnutHerringbone() {
  const texture = paintedTexture(512, 512, (ctx) => {
    ctx.fillStyle = "#bfa07a";
    ctx.fillRect(0, 0, 512, 512);
    const random = grainRandom(419);
    const step = 64;
    const tones = ["#ceb28b", "#c5a67e", "#d4ba96", "#be9f76", "#cab08a"];
    for (let gy = -2; gy < 12; gy++) {
      for (let gx = -2; gx < 12; gx++) {
        const px = gx * step;
        const py = gy * step;
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate((gx + gy) % 2 === 0 ? Math.PI / 4 : -Math.PI / 4);
        ctx.fillStyle = tones[(Math.abs(gx * 3 + gy * 7) + Math.floor(random() * 2)) % tones.length];
        ctx.fillRect(0, 0, step * 1.42, step * 0.48);
        ctx.strokeStyle = "rgba(122, 92, 60, 0.22)";
        ctx.lineWidth = 1.2;
        ctx.strokeRect(0, 0, step * 1.42, step * 0.48);
        // Subtle sunlit oak grain highlight
        ctx.strokeStyle = "rgba(255, 246, 230, 0.20)";
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.moveTo(4, step * 0.18);
        ctx.lineTo(step * 1.35, step * 0.22);
        ctx.stroke();
        ctx.restore();
      }
    }
  });
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.repeat.set(3.2, 1.5);
  return texture;
}

/** Tactile medium-warm woven oatmeal-taupe linen backing for the 2900K Archive Gallery shelves. */
export function archiveLinenGrain() {
  const texture = paintedTexture(512, 512, (ctx) => {
    ctx.fillStyle = "#c3b096";
    ctx.fillRect(0, 0, 512, 512);
    const random = grainRandom(733);
    // Crisp fine horizontal weft + vertical warp linen weave threads
    for (let y = 0; y < 512; y += 3) {
      ctx.fillStyle = y % 6 === 0 ? "rgba(255, 250, 240, 0.085)" : "rgba(118, 98, 76, 0.075)";
      ctx.fillRect(0, y, 512, 1.5);
    }
    for (let x = 0; x < 512; x += 4) {
      ctx.fillStyle = x % 8 === 0 ? "rgba(255, 250, 240, 0.065)" : "rgba(112, 92, 70, 0.065)";
      ctx.fillRect(x, 0, 1.5, 512);
    }
    // Subtle organic slub flecks for authentic Belgian bookcloth / woven linen warmth
    for (let i = 0; i < 1600; i++) {
      ctx.fillStyle = i % 2 === 0 ? "rgba(255, 250, 242, 0.06)" : "rgba(98, 80, 60, 0.07)";
      ctx.fillRect(random() * 512, random() * 512, 2 + random() * 8, 1.2);
    }
  });
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.repeat.set(1.6, 2.2);
  return texture;
}

/** Airy warm oatmeal-linen acoustic wool felt calibrated to the sunlit Oxygen Classroom render. */
export function corkGrain() {
  const texture = paintedTexture(512, 320, (ctx) => {
    const base = ctx.createLinearGradient(0, 0, 512, 320);
    base.addColorStop(0, "#ded4c3");
    base.addColorStop(0.5, "#d4c8b5");
    base.addColorStop(1, "#dbd0bf");
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, 512, 320);
    const random = grainRandom(181);
    // Delicate architectural vertical weave shadow lines
    for (let x = 0; x < 512; x += 6) {
      ctx.fillStyle = x % 12 === 0 ? "rgba(255, 252, 245, 0.12)" : "rgba(156, 140, 120, 0.06)";
      ctx.fillRect(x, 0, 1.2, 320);
    }
    // Fine heathered oatmeal-linen wool-felt fibers
    for (let i = 0; i < 8200; i++) {
      const x = random() * 512;
      const y = random() * 320;
      const len = 1.8 + random() * 4.4;
      const angle = random() * Math.PI;
      ctx.strokeStyle = [
        "rgba(252, 248, 240, 0.30)",
        "rgba(164, 148, 128, 0.16)",
        "rgba(232, 222, 206, 0.24)",
        "rgba(182, 166, 146, 0.14)",
      ][i % 4];
      ctx.lineWidth = 0.6;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(angle) * len, y + Math.sin(angle) * len);
      ctx.stroke();
    }
  });
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  return texture;
}

/** Crisp cotton paper finish for notebooks and cards. */
export function paperGrain() {
  return paintedTexture(256, 256, (ctx) => {
    ctx.fillStyle = "#fdfbf6";
    ctx.fillRect(0, 0, 256, 256);
    const random = grainRandom(392);
    for (let fleck = 0; fleck < 1600; fleck++) {
      ctx.fillStyle = fleck % 4 === 0 ? "rgba(196, 178, 158, 0.16)" : "rgba(182, 166, 146, 0.08)";
      ctx.fillRect(random() * 256, random() * 256, 0.4 + random() * 1.6, 0.4 + random() * 0.9);
    }
  });
}

/** Tactile linear bump map for honey-oak floorboards (plank micro-bevels + brushed wood fibers). */
export function oakBump() {
  const texture = paintedTexture(
    512,
    256,
    (ctx) => {
      ctx.fillStyle = "#888888";
      ctx.fillRect(0, 0, 512, 256);
      const random = grainRandom(211);
      // Horizontal plank seams + subtle staggered end joints
      for (let row = 0; row < 4; row++) {
        const y = row * 64;
        ctx.fillStyle = "#484848";
        ctx.fillRect(0, y, 512, 2.2);
        ctx.fillStyle = "#9d9d9d";
        ctx.fillRect(0, y + 2.2, 512, 1.2);
        const jointX = (row * 168 + 82) % 512;
        ctx.fillStyle = "#525252";
        ctx.fillRect(jointX, y, 2, 64);
      }
      for (let i = 0; i < 420; i++) {
        const y = random() * 256;
        const x = random() * 440;
        ctx.strokeStyle = i % 2 === 0 ? "rgba(255,255,255,0.16)" : "rgba(40,40,40,0.18)";
        ctx.lineWidth = 0.5 + random() * 1.1;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + 36 + random() * 110, y + (random() - 0.5) * 2.2);
        ctx.stroke();
      }
    },
    true,
  );
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  return texture;
}

/** Matching linear roughness map for satin-waxed oak planks (duller seams/pores, silky fibers). */
export function oakRoughness() {
  const texture = paintedTexture(
    512,
    256,
    (ctx) => {
      ctx.fillStyle = "#767676";
      ctx.fillRect(0, 0, 512, 256);
      const random = grainRandom(519);
      for (let row = 0; row < 4; row++) {
        const y = row * 64;
        ctx.fillStyle = "#d0d0d0";
        ctx.fillRect(0, y, 512, 3);
      }
      for (let i = 0; i < 360; i++) {
        ctx.fillStyle = i % 3 === 0 ? "rgba(210,210,210,0.22)" : "rgba(92,92,92,0.18)";
        ctx.fillRect(random() * 512, random() * 256, 18 + random() * 72, 1 + random() * 2);
      }
    },
    true,
  );
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  return texture;
}

/** Tactile linear bump map for architectural acoustic wool felt wave walls. */
export function feltBump() {
  const texture = paintedTexture(
    512,
    320,
    (ctx) => {
      ctx.fillStyle = "#808080";
      ctx.fillRect(0, 0, 512, 320);
      const random = grainRandom(733);
      for (let x = 0; x < 512; x += 6) {
        ctx.fillStyle = x % 12 === 0 ? "#9c9c9c" : "#6b6b6b";
        ctx.fillRect(x, 0, 1.5, 320);
      }
      for (let i = 0; i < 6500; i++) {
        const x = random() * 512;
        const y = random() * 320;
        ctx.fillStyle = i % 2 === 0 ? "rgba(235,235,235,0.22)" : "rgba(55,55,55,0.22)";
        ctx.fillRect(x, y, 1.6 + random() * 2.4, 1.2 + random() * 2.0);
      }
    },
    true,
  );
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  return texture;
}

/** Cozy woven bouclé fabric bump map for reading & lounge armchairs. */
export function boucleBump() {
  const texture = paintedTexture(
    256,
    256,
    (ctx) => {
      ctx.fillStyle = "#808080";
      ctx.fillRect(0, 0, 256, 256);
      const random = grainRandom(907);
      for (let y = 0; y < 256; y += 6) {
        for (let x = 0; x < 256; x += 6) {
          const shade = 104 + Math.floor(random() * 56);
          ctx.fillStyle = `rgb(${shade},${shade},${shade})`;
          ctx.beginPath();
          ctx.arc(x + (y % 12 === 0 ? 0 : 3), y, 2.3, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    },
    true,
  );
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.repeat.set(3, 3);
  return texture;
}

/** Soft sunlit volumetric-feel light-shaft alpha gradient for south arched windows. */
export function sunbeamTexture() {
  return paintedTexture(256, 512, (ctx) => {
    const grad = ctx.createLinearGradient(0, 0, 0, 512);
    grad.addColorStop(0, "rgba(255, 241, 206, 0.42)");
    grad.addColorStop(0.32, "rgba(255, 238, 198, 0.22)");
    grad.addColorStop(0.76, "rgba(255, 236, 194, 0.06)");
    grad.addColorStop(1, "rgba(255, 236, 194, 0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 512);

    // Soft side edge vignette so light shafts never look like hard rectangles
    ctx.globalCompositeOperation = "destination-in";
    const horiz = ctx.createLinearGradient(0, 0, 256, 0);
    horiz.addColorStop(0, "rgba(0,0,0,0)");
    horiz.addColorStop(0.22, "rgba(0,0,0,1)");
    horiz.addColorStop(0.78, "rgba(0,0,0,1)");
    horiz.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = horiz;
    ctx.fillRect(0, 0, 256, 512);
  });
}


/** Signature circular cream classroom rug with colorful playful dash border from classroom.jpg! */
export function classroomCircleRugTexture() {
  return paintedTexture(512, 512, (ctx) => {
    ctx.clearRect(0, 0, 512, 512);
    const cx = 256;
    const cy = 256;
    const radius = 246;
    // Soft woven off-white cream wool rug disc
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fillStyle = "#f4f1e8";
    ctx.fill();
    ctx.clip();

    const random = grainRandom(823);
    for (let i = 0; i < 4200; i++) {
      const a = random() * Math.PI * 2;
      const r = Math.sqrt(random()) * radius;
      ctx.fillStyle = i % 2 === 0 ? "rgba(218, 210, 196, 0.24)" : "rgba(255, 255, 255, 0.30)";
      ctx.fillRect(cx + Math.cos(a) * r, cy + Math.sin(a) * r, 2.2, 1.4);
    }

    // Playful colorful woven dash border around circumference (faithful to classroom.jpg!)
    const palette = [
      "#d95538",
      "#e8a63c",
      "#29659e",
      "#8eb4c9",
      "#2e3940",
      "#d4683b",
      "#e4b94c",
      "#528674",
    ];
    const dashes = 44;
    for (let i = 0; i < dashes; i++) {
      const theta = (i / dashes) * Math.PI * 2;
      ctx.save();
      ctx.translate(cx + Math.cos(theta) * (radius - 26), cy + Math.sin(theta) * (radius - 26));
      ctx.rotate(theta + Math.PI / 2);
      ctx.fillStyle = palette[i % palette.length];
      ctx.beginPath();
      ctx.roundRect(-6.5, -14, 13, 28, 3.5);
      ctx.fill();
      ctx.restore();
    }
    // Delicate stitched cream binding rim
    ctx.strokeStyle = "rgba(186, 176, 158, 0.55)";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(cx, cy, radius - 2, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  });
}

/** Soft checkered cream-and-oatmeal cushioned play mat beneath the felt wave wall (from classroom.jpg!). */
export function playMatTexture() {
  const texture = paintedTexture(512, 256, (ctx) => {
    const cols = 8;
    const rows = 4;
    const cw = 512 / cols;
    const rh = 256 / rows;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        ctx.fillStyle = (r + c) % 2 === 0 ? "#efeae0" : "#ddd3c3";
        ctx.fillRect(c * cw, r * rh, cw, rh);
        ctx.strokeStyle = "rgba(182, 170, 150, 0.35)";
        ctx.lineWidth = 1.5;
        ctx.strokeRect(c * cw + 0.75, r * rh + 0.75, cw - 1.5, rh - 1.5);
      }
    }
  });
  return texture;
}
