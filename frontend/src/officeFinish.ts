import { CanvasTexture, RepeatWrapping, SRGBColorSpace } from "three";
import type { LightingMood } from "./officeData";

function paintedTexture(
  width: number,
  height: number,
  draw: (context: CanvasRenderingContext2D) => void,
) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Scene textures are unavailable");
  draw(context);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

function grainRandom(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

/** Direction A warm honey-oak grain for sunlit studio floorboards and low architectural tables. */
export function oakGrain() {
  const texture = paintedTexture(512, 256, (ctx) => {
    const grad = ctx.createLinearGradient(0, 0, 512, 256);
    grad.addColorStop(0, "#e2cca9");
    grad.addColorStop(0.45, "#d6bc95");
    grad.addColorStop(1, "#dfc6a1");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 256);
    const random = grainRandom(96);
    // Subtle organic wood cathedral rings & fine brushed fibers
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
          ? "rgba(142, 104, 68, 0.26)"
          : line % 3 === 0
            ? "rgba(166, 129, 92, 0.16)"
            : "rgba(255, 244, 224, 0.14)";
      ctx.lineWidth = 0.4 + random() * 0.95;
      ctx.stroke();
    }
    for (let pore = 0; pore < 750; pore++) {
      ctx.fillStyle = "rgba(128, 92, 58, 0.10)";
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

/** Refined architectural acoustic oatmeal-taupe wool felt for the continuous right wave wall. */
export function corkGrain() {
  const texture = paintedTexture(512, 320, (ctx) => {
    const base = ctx.createLinearGradient(0, 0, 512, 320);
    base.addColorStop(0, "#c5b9a8");
    base.addColorStop(0.5, "#b8aa97");
    base.addColorStop(1, "#c1b4a2");
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, 512, 320);
    const random = grainRandom(181);
    // Delicate architectural vertical weave shadow lines
    for (let x = 0; x < 512; x += 6) {
      ctx.fillStyle = x % 12 === 0 ? "rgba(246, 240, 232, 0.08)" : "rgba(122, 108, 92, 0.05)";
      ctx.fillRect(x, 0, 1.2, 320);
    }
    // Fine heathered wool-felt fibers
    for (let i = 0; i < 8200; i++) {
      const x = random() * 512;
      const y = random() * 320;
      const len = 1.8 + random() * 4.4;
      const angle = random() * Math.PI;
      ctx.strokeStyle = [
        "rgba(244, 237, 227, 0.26)",
        "rgba(130, 114, 98, 0.18)",
        "rgba(214, 202, 186, 0.22)",
        "rgba(154, 138, 122, 0.16)",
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

/** Serene Nordic courtyard sky backdrop tailored to living time-of-day moods. */
export function gardenView(mood: LightingMood = "afternoon") {
  return paintedTexture(1024, 448, (ctx) => {
    const random = grainRandom(321);
    const sky = ctx.createLinearGradient(0, 0, 0, 395);
    if (mood === "evening") {
      sky.addColorStop(0, "#182842");
      sky.addColorStop(0.45, "#284163");
      sky.addColorStop(0.78, "#4b627b");
      sky.addColorStop(1, "#7b7876");
    } else if (mood === "morning") {
      sky.addColorStop(0, "#b8d9ee");
      sky.addColorStop(0.55, "#deedf4");
      sky.addColorStop(1, "#f4f6ee");
    } else {
      sky.addColorStop(0, "#c8dfeb");
      sky.addColorStop(0.48, "#e6efe8");
      sky.addColorStop(0.84, "#f7efe0");
      sky.addColorStop(1, "#f6e8d2");
    }
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, 1024, 448);

    const cloudColor =
      mood === "evening"
        ? "rgba(128, 152, 184, 0.18)"
        : mood === "morning"
          ? "rgba(255, 255, 255, 0.65)"
          : "rgba(255, 250, 238, 0.68)";
    for (const [cx, cy, scale] of [
      [175, 118, 1.05],
      [480, 108, 1.3],
      [810, 128, 1.02],
    ]) {
      ctx.fillStyle = cloudColor;
      for (let i = 0; i < 5; i++) {
        ctx.beginPath();
        ctx.ellipse(
          cx + (i - 2) * 34 * scale,
          cy - (i % 2) * 7 * scale,
          (42 + (i % 2) * 14) * scale,
          (14 + (i % 3) * 5) * scale,
          0,
          0,
          Math.PI * 2,
        );
        ctx.fill();
      }
    }

    const hillPalette =
      mood === "evening"
        ? ["#243439", "#2a3b3e", "#324545"]
        : mood === "morning"
          ? ["#c5d5bf", "#cddcc7", "#d8e3d1"]
          : ["#cfd7c2", "#d8dec8", "#e2e5d3"];
    ctx.fillStyle = hillPalette[0];
    ctx.fillRect(0, 348, 1024, 100);
    for (let hill = 0; hill < 6; hill++) {
      ctx.fillStyle = hillPalette[hill % 3];
      ctx.beginPath();
      ctx.ellipse(hill * 208, 362, 180, 48, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    const leafPalette =
      mood === "evening"
        ? ["rgba(38,58,56,0.75)", "rgba(48,71,67,0.65)", "rgba(32,49,50,0.78)"]
        : mood === "morning"
          ? ["rgba(145,176,138,0.58)", "rgba(166,192,150,0.52)", "rgba(128,162,130,0.48)"]
          : ["rgba(154,178,136,0.58)", "rgba(176,192,148,0.54)", "rgba(136,162,126,0.46)"];
    for (let tree = 0; tree < 22; tree++) {
      const x = 18 + tree * 47 + random() * 18;
      const y = 262 + random() * 48;
      ctx.strokeStyle = mood === "evening" ? "rgba(44,50,56,0.5)" : "rgba(138,128,110,0.38)";
      ctx.lineWidth = 1.4 + random() * 1.8;
      ctx.beginPath();
      ctx.moveTo(x, 362);
      ctx.quadraticCurveTo(x + 4, y + 48, x - 2, y + 10);
      ctx.stroke();
      for (let leaf = 0; leaf < 18; leaf++) {
        ctx.fillStyle = leafPalette[leaf % leafPalette.length];
        ctx.beginPath();
        ctx.ellipse(
          x + (random() - 0.5) * 64,
          y + (random() - 0.35) * 52,
          8 + random() * 16,
          6 + random() * 12,
          random() * Math.PI,
          0,
          Math.PI * 2,
        );
        ctx.fill();
      }
    }
  });
}
