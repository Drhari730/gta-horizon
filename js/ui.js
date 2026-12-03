(function () {
  "use strict";

  let toastTimer = null;
  let lastHealth = 100;
  let damageFlashTimer = null;
  let reticleHitTimer = null;

  function $(id) {
    return document.getElementById(id);
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatPromptHtml(text) {
    const safe = escapeHtml(text);
    return safe.replace(/\[([^\]]+)\]/g, "<kbd>$1</kbd>");
  }

  function updateStats(stats) {
    if (!stats) return;

    const cashEl = $("hud-cash");
    if (cashEl && typeof stats.cash === "number") {
      cashEl.textContent = "$" + Math.max(0, Math.floor(stats.cash)).toLocaleString("en-US");
    }

    const health = Math.max(0, Math.min(100, Number(stats.health ?? 100)));
    const healthEl = $("hud-health");
    if (healthEl) {
      healthEl.style.width = health + "%";
      healthEl.classList.toggle("low", health <= 28);
    }

    if (health < lastHealth - 1) {
      const fx = $("screen-fx");
      if (fx) {
        fx.classList.add("damage-flash");
        if (damageFlashTimer) window.clearTimeout(damageFlashTimer);
        damageFlashTimer = window.setTimeout(() => {
          fx.classList.remove("damage-flash");
        }, 220);
      }
    }
    lastHealth = health;

    const armor = Math.max(0, Math.min(100, Number(stats.armor ?? 0)));
    const armorEl = $("hud-armor");
    if (armorEl) {
      armorEl.style.width = armor + "%";
    }

    const wanted = Math.max(0, Math.min(5, Math.floor(Number(stats.wanted ?? 0))));
    const starsWrap = $("hud-stars");
    if (starsWrap) {
      starsWrap.classList.toggle("police-flash", wanted >= 1);
      const stars = starsWrap.querySelectorAll(".star");
      stars.forEach((starEl, index) => {
        starEl.classList.toggle("active", index < wanted);
      });
    }

    const minimapWrap = $("minimap-wrap");
    if (minimapWrap) {
      minimapWrap.classList.toggle("wanted", wanted >= 1);
    }

    const fxEl = $("screen-fx");
    if (fxEl) {
      fxEl.classList.toggle("wanted-pulse", wanted >= 1);
    }

    const weaponEl = $("hud-weapon");
    const weaponTextEl = $("hud-weapon-text");
    const weaponNorm = String(stats.weapon || "fist").toLowerCase();
    const weaponLabel = stats.inVehicle
      ? "VEHICLE"
      : weaponNorm.toUpperCase();
    if (weaponTextEl) {
      weaponTextEl.textContent = weaponLabel;
    } else if (weaponEl) {
      weaponEl.textContent = weaponLabel;
    }

    const hotbarEl = $("hud-weapon-hotbar");
    if (hotbarEl) {
      hotbarEl.classList.toggle("in-vehicle", Boolean(stats.inVehicle));
      const slots = hotbarEl.querySelectorAll(".weapon-slot");
      slots.forEach((slotEl) => {
        const key = slotEl.getAttribute("data-weapon");
        slotEl.classList.toggle("active", !stats.inVehicle && key === weaponNorm);
      });
    }

    const districtEl = $("hud-district");
    if (districtEl && stats.district) {
      districtEl.textContent = stats.district;
    }

    const clockEl = $("hud-clock");
    if (clockEl && stats.timeStr) {
      clockEl.textContent = stats.timeStr;
    }

    const speedWrap = $("hud-speed-wrap");
    const speedEl = $("hud-speed");
    if (speedWrap && speedEl) {
      if (stats.inVehicle) {
        speedWrap.classList.remove("hidden");
        speedEl.textContent = String(Math.max(0, Math.round(Number(stats.speedMph) || 0)));
      } else {
        speedWrap.classList.add("hidden");
      }
    }
  }

  function setPrompt(textOrEmpty) {
    const promptEl = $("hud-prompt");
    if (!promptEl) return;
    const text = textOrEmpty ? String(textOrEmpty).trim() : "";
    if (!text) {
      promptEl.classList.add("hidden");
      promptEl.innerHTML = "";
      return;
    }
    promptEl.innerHTML = formatPromptHtml(text);
    promptEl.classList.remove("hidden");
  }

  function setMission(title, desc) {
    const cardEl = $("mission-card");
    const titleEl = $("mission-title");
    const descEl = $("mission-desc");
    if (!title && !desc) {
      if (cardEl) cardEl.classList.add("hidden");
      return;
    }
    if (cardEl) cardEl.classList.remove("hidden");
    if (titleEl) titleEl.textContent = title || "";
    if (descEl) descEl.textContent = desc || "";
  }

  function showToast(text, color) {
    const toastEl = $("radio-toast");
    const textEl = $("radio-toast-text");
    const badgeEl = toastEl ? toastEl.querySelector(".toast-badge") : null;
    if (!toastEl) return;

    const msg = String(text || "");
    if (textEl) {
      textEl.textContent = msg;
    } else {
      toastEl.textContent = msg;
    }

    const isRadio = msg.toLowerCase().includes("fm") || msg.toLowerCase().includes("radio") || msg.toLowerCase().includes("beats") || msg.toLowerCase().includes("classics") || msg.toLowerCase().includes("scanner");
    if (badgeEl) {
      badgeEl.textContent = isRadio ? "RADIO" : "HORIZON";
      badgeEl.style.color = color || "var(--accent-neon)";
    }

    if (color) {
      toastEl.style.borderColor = color;
      const glow = /^#[0-9a-f]{6}$/i.test(color) ? `${color}44` : "rgba(34, 211, 238, 0.25)";
      toastEl.style.boxShadow = `0 10px 28px rgba(0, 0, 0, 0.6), 0 0 18px ${glow}`;
    } else {
      toastEl.style.borderColor = "rgba(34, 211, 238, 0.45)";
      toastEl.style.boxShadow = "0 10px 28px rgba(0, 0, 0, 0.6), 0 0 18px rgba(34, 211, 238, 0.2)";
    }

    toastEl.classList.remove("hidden");
    if (toastTimer) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      toastEl.classList.add("hidden");
    }, 3000);
  }

  function drawMinimap(worldData, playerState, vehiclesList, pedsList, missionTarget) {
    const canvas = $("minimap-canvas");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const size = canvas.width;
    const half = size / 2;
    const px = playerState ? Number(playerState.x) || 0 : 0;
    const pz = playerState ? Number(playerState.z) || 0 : 0;
    const pyaw = playerState ? Number(playerState.yaw) || 0 : 0;

    // True GTA local radar: fixed 210m view radius centered on the player
    const viewRadius = 210;
    const scale = half / viewRadius;

    ctx.clearRect(0, 0, size, size);

    // Base terrain background
    ctx.fillStyle = "#101827";
    ctx.fillRect(0, 0, size, size);

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, size, size);
    ctx.clip();
    ctx.translate(half, half);

    const toMapX = (wx) => (wx - px) * scale;
    const toMapY = (wz) => (wz - pz) * scale;
    const rectInView = (mx, my, mw, md) =>
      !(mx + mw < -half - 4 || mx > half + 4 || my + md < -half - 4 || my > half + 4);

    if (worldData) {
      // Water bodies
      if (Array.isArray(worldData.water)) {
        ctx.fillStyle = "#0e3a5c";
        for (let i = 0; i < worldData.water.length; i++) {
          const w = worldData.water[i];
          const mw = w.w * scale;
          const md = w.d * scale;
          const mx = toMapX(w.x) - mw / 2;
          const my = toMapY(w.z) - md / 2;
          if (!rectInView(mx, my, mw, md)) continue;
          ctx.fillRect(mx, my, mw, md);
        }
      }

      // Optional land / island overlays if provided by expanded world
      if (Array.isArray(worldData.islands)) {
        for (let i = 0; i < worldData.islands.length; i++) {
          const isl = worldData.islands[i];
          const mw = isl.w * scale;
          const md = isl.d * scale;
          const mx = toMapX(isl.x) - mw / 2;
          const my = toMapY(isl.z) - md / 2;
          if (!rectInView(mx, my, mw, md)) continue;
          ctx.fillStyle = isl.color || "#3b4a3f";
          ctx.fillRect(mx, my, mw, md);
        }
      }

      // Roads
      if (Array.isArray(worldData.roads)) {
        ctx.fillStyle = "#293548";
        for (let i = 0; i < worldData.roads.length; i++) {
          const r = worldData.roads[i];
          const mw = Math.max(1.5, r.w * scale);
          const md = Math.max(1.5, r.d * scale);
          const mx = toMapX(r.x) - mw / 2;
          const my = toMapY(r.z) - md / 2;
          if (!rectInView(mx, my, mw, md)) continue;
          ctx.fillRect(mx, my, mw, md);
        }
      }

      // Buildings
      if (Array.isArray(worldData.buildings)) {
        for (let i = 0; i < worldData.buildings.length; i++) {
          const b = worldData.buildings[i];
          const mw = Math.max(2, b.w * scale);
          const md = Math.max(2, b.d * scale);
          const mx = toMapX(b.x) - mw / 2;
          const my = toMapY(b.z) - md / 2;
          if (!rectInView(mx, my, mw, md)) continue;
          ctx.fillStyle = b.color || "#475569";
          ctx.fillRect(mx, my, mw, md);
        }
      }

      // World boundary frame
      if (typeof worldData.bounds === "number") {
        const b = worldData.bounds;
        ctx.strokeStyle = "rgba(248, 113, 113, 0.55)";
        ctx.lineWidth = 1.5;
        ctx.strokeRect(toMapX(-b), toMapY(-b), b * 2 * scale, b * 2 * scale);
      }
    }

    // Subtle radar range ring (~105m)
    ctx.strokeStyle = "rgba(255, 255, 255, 0.06)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(0, 0, half * 0.5, 0, Math.PI * 2);
    ctx.stroke();

    // Pedestrians (clipped to local radar)
    if (Array.isArray(pedsList)) {
      for (let i = 0; i < pedsList.length; i++) {
        const ped = pedsList[i];
        if (!ped || ped.alive === false) continue;
        const mx = toMapX(ped.x);
        const my = toMapY(ped.z);
        if (Math.abs(mx) > half - 2 || Math.abs(my) > half - 2) continue;

        ctx.beginPath();
        ctx.arc(mx, my, ped.isCop ? 3 : 1.9, 0, Math.PI * 2);
        ctx.fillStyle = ped.isCop ? "#ef4444" : "rgba(226, 232, 240, 0.65)";
        ctx.fill();
      }
    }

    // Vehicles (clipped to local radar)
    const nowSec = performance.now() * 0.006;
    if (Array.isArray(vehiclesList)) {
      for (let i = 0; i < vehiclesList.length; i++) {
        const v = vehiclesList[i];
        if (!v) continue;
        const mx = toMapX(v.x);
        const my = toMapY(v.z);
        if (Math.abs(mx) > half + 4 || Math.abs(my) > half + 4) continue;

        ctx.save();
        ctx.translate(mx, my);
        ctx.rotate(Math.PI - (v.yaw || 0));
        if (v.isHelicopter) {
          ctx.fillStyle = v.occupied ? "#22d3ee" : "#facc15";
          ctx.fillRect(-5, -1, 10, 2);
          ctx.fillRect(-1, -5, 2, 10);
          ctx.beginPath();
          ctx.arc(0, 0, 2.4, 0, Math.PI * 2);
          ctx.fill();
        } else if (v.isBoat) {
          ctx.fillStyle = v.occupied ? "#22d3ee" : "#38bdf8";
          ctx.beginPath();
          ctx.moveTo(0, -5);
          ctx.lineTo(3, 3.5);
          ctx.lineTo(-3, 3.5);
          ctx.closePath();
          ctx.fill();
        } else {
          if (v.isPolice) {
            ctx.fillStyle = Math.sin(nowSec * 2 + i) > 0 ? "#ef4444" : "#3b82f6";
          } else if (v.occupied) {
            ctx.fillStyle = "#22d3ee";
          } else {
            ctx.fillStyle = "#94a3b8";
          }
          ctx.fillRect(-2.4, -3.8, 4.8, 7.6);
        }
        ctx.restore();
      }
    }

    // Mission Target Waypoint (edge-pinned directional blip when beyond viewRadius)
    if (missionTarget && typeof missionTarget.x === "number" && typeof missionTarget.z === "number") {
      const tx = toMapX(missionTarget.x);
      const ty = toMapY(missionTarget.z);
      const color = missionTarget.color || "#facc15";
      const distPx = Math.hypot(tx, ty);
      const edgeR = half - 11;

      if (distPx <= edgeR) {
        const pulse = 5 + Math.sin(nowSec * 1.4) * 2;
        ctx.beginPath();
        ctx.arc(tx, ty, pulse, 0, Math.PI * 2);
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(tx, ty, 4, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
      } else {
        const ang = Math.atan2(ty, tx);
        const ex = Math.cos(ang) * edgeR;
        const ey = Math.sin(ang) * edgeR;
        ctx.save();
        ctx.translate(ex, ey);

        ctx.beginPath();
        ctx.arc(0, 0, 6.5, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(10, 14, 23, 0.85)";
        ctx.fill();
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.6;
        ctx.stroke();

        ctx.rotate(ang);
        ctx.beginPath();
        ctx.moveTo(4.5, 0);
        ctx.lineTo(-3, -3.5);
        ctx.lineTo(-3, 3.5);
        ctx.closePath();
        ctx.fillStyle = color;
        ctx.fill();
        ctx.restore();
      }
    }

    // Player Chevron at center
    ctx.save();
    ctx.rotate(-pyaw + Math.PI);
    ctx.beginPath();
    ctx.moveTo(0, -7.5);
    ctx.lineTo(5.5, 6);
    ctx.lineTo(0, 3);
    ctx.lineTo(-5.5, 6);
    ctx.closePath();
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = "#0f172a";
    ctx.stroke();
    ctx.restore();

    ctx.restore();

    // Outer radar ring vignette
    ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(half, half, half - 18, 0, Math.PI * 2);
    ctx.stroke();
  }

  function setReticle(opts) {
    const reticle = $("aim-reticle");
    if (!reticle) return;
    const cfg = opts || {};
    const visible = Boolean(cfg.visible);
    reticle.classList.toggle("hidden", !visible);
    if (!visible) {
      reticle.classList.remove("locked", "hit");
      return;
    }
    reticle.classList.toggle("locked", Boolean(cfg.locked));
    if (cfg.hit) {
      reticle.classList.add("hit");
      if (reticleHitTimer) window.clearTimeout(reticleHitTimer);
      reticleHitTimer = window.setTimeout(() => {
        reticle.classList.remove("hit");
      }, 140);
    }
  }

  // Wire menu audio buttons safely if clicked before or during gameplay
  document.addEventListener("DOMContentLoaded", () => {
    const muteBtn = $("btn-menu-mute");
    const radioBtn = $("btn-menu-radio");

    if (muteBtn) {
      muteBtn.addEventListener("click", () => {
        if (window.GTAAudio && typeof window.GTAAudio.toggleMute === "function") {
          const muted = window.GTAAudio.toggleMute();
          muteBtn.textContent = muted ? "Audio: Muted" : "Audio: On";
        }
      });
    }

    if (radioBtn) {
      radioBtn.addEventListener("click", () => {
        if (window.GTAAudio && typeof window.GTAAudio.toggleRadio === "function") {
          const station = window.GTAAudio.toggleRadio();
          radioBtn.textContent = "Radio: " + station;
          showToast(station, "#22d3ee");
        }
      });
    }
  });

  window.GTAHud = {
    updateStats,
    setPrompt,
    setMission,
    showToast,
    drawMinimap,
    setReticle
  };
})();
