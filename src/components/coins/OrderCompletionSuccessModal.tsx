import React, { useEffect, useRef } from 'react';
import { motion } from 'motion/react';
import { X } from 'lucide-react';
import { CenteredOrderModal } from './CenteredOrderModal';

export type DeliverySuccessCategory = 'coins' | 'player';

/**
 * Strictly maps SOMPLAY product types to the two delivery confirmation categories:
 * - 'player' -> Player delivery copy
 * - 'coins', 'discount' (and any non-player fallback) -> Coins delivery copy
 */
export function resolveDeliverySuccessCategory(
  productType: string | null | undefined
): DeliverySuccessCategory {
  const normalized = String(productType ?? '').trim().toLowerCase();
  return normalized === 'player' ? 'player' : 'coins';
}

const DELIVERY_SUCCESS_COPY: Record<
  DeliverySuccessCategory,
  {
    title: string;
    mainMessage: string;
    supportingMessage: string;
  }
> = {
  coins: {
    title: 'Successful!',
    mainMessage: 'Your coins have been successfully delivered.',
    supportingMessage: 'Open the game and check if your coins have arrived.',
  },
  player: {
    title: 'Successful!',
    mainMessage: 'Your player has been successfully delivered.',
    supportingMessage: 'Open the game and check if your player has arrived.',
  },
};

const CONFETTI_COLORS = [
  '#D90429',
  '#FF2E4D',
  '#FFFFFF',
  '#F8FAFC',
  '#FDE68A',
  '#F59E0B',
  '#FB7185',
];

type ParticleShape = 'rect' | 'circle' | 'diamond' | 'spark';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  gravity: number;
  drag: number;
  size: number;
  color: string;
  shape: ParticleShape;
  rotation: number;
  rotationSpeed: number;
  alpha: number;
  decay: number;
  wobble: number;
  wobbleSpeed: number;
  wobbleAmp: number;
}

interface Shockwave {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  color: string;
  alpha: number;
}

function DualSideCelebrationCanvas({ active }: { active: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!active || typeof window === 'undefined') return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      return;
    }

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    const timers: number[] = [];
    const particles: Particle[] = [];
    const shockwaves: Shockwave[] = [];
    let width = window.innerWidth;
    let height = window.innerHeight;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const spawnSideCannon = (
      side: 'left' | 'right',
      originYRatio: number,
      count: number,
      powerScale: number
    ) => {
      const originX = side === 'left' ? -8 : width + 8;
      const originY = height * originYRatio;
      const dir = side === 'left' ? 1 : -1;
      const isCompact = width < 640;
      const baseSpeed = (isCompact ? 9.5 : 13.5) * powerScale;

      for (let i = 0; i < count; i++) {
        // Angle fan launching inward and upward across the viewport
        const angleSpread = (Math.random() * 0.92 - 0.18) * (Math.PI / 2);
        const speed = baseSpeed * (0.48 + Math.random() * 0.78);
        const isSpark = i % 5 === 0;
        const shapes: ParticleShape[] = ['rect', 'rect', 'circle', 'diamond'];
        const shape: ParticleShape = isSpark
          ? 'spark'
          : shapes[Math.floor(Math.random() * shapes.length)];

        particles.push({
          x: originX,
          y: originY + (Math.random() - 0.5) * 44,
          vx: Math.cos(angleSpread) * speed * dir,
          vy: -Math.abs(Math.sin(angleSpread) * speed) - Math.random() * 3.8,
          gravity: isSpark ? 0.16 : 0.21 + Math.random() * 0.08,
          drag: isSpark ? 0.962 : 0.978,
          size: isSpark ? 2.5 + Math.random() * 2 : 5 + Math.random() * 5.5,
          color:
            CONFETTI_COLORS[Math.floor(Math.random() * CONFETTI_COLORS.length)],
          shape,
          rotation: Math.random() * Math.PI * 2,
          rotationSpeed: (Math.random() - 0.5) * 0.26,
          alpha: 1,
          decay: isSpark ? 0.015 + Math.random() * 0.012 : 0.0055 + Math.random() * 0.0045,
          wobble: Math.random() * Math.PI * 2,
          wobbleSpeed: 0.07 + Math.random() * 0.08,
          wobbleAmp: isSpark ? 0 : 0.9 + Math.random() * 1.4,
        });
      }
    };

    const spawnFireworkBurst = (
      xRatio: number,
      yRatio: number,
      accent: string
    ) => {
      const cx = width * xRatio;
      const cy = height * yRatio;
      const isCompact = width < 640;
      const count = isCompact ? 20 : 28;
      const speedMax = isCompact ? 5.2 : 7.2;

      shockwaves.push({
        x: cx,
        y: cy,
        radius: 6,
        maxRadius: isCompact ? 62 : 92,
        color: accent,
        alpha: 0.75,
      });

      for (let i = 0; i < count; i++) {
        const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.18;
        const speed = speedMax * (0.45 + Math.random() * 0.65);
        particles.push({
          x: cx,
          y: cy,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 0.6,
          gravity: 0.09,
          drag: 0.952,
          size: 2.2 + Math.random() * 2.4,
          color:
            i % 3 === 0
              ? '#FFFFFF'
              : i % 3 === 1
                ? accent
                : '#FDE68A',
          shape: 'spark',
          rotation: angle,
          rotationSpeed: 0,
          alpha: 1,
          decay: 0.016 + Math.random() * 0.01,
          wobble: 0,
          wobbleSpeed: 0,
          wobbleAmp: 0,
        });
      }
    };

    resize();
    window.addEventListener('resize', resize);

    const isCompact = width < 640;
    const primaryCount = isCompact ? 34 : 52;
    const secondaryCount = isCompact ? 22 : 34;

    // Opening dual-side cannon burst
    spawnSideCannon('left', 0.62, primaryCount, 1.0);
    spawnSideCannon('right', 0.62, primaryCount, 1.0);

    // Dual-side celebratory firework blooms
    timers.push(
      window.setTimeout(() => {
        spawnFireworkBurst(0.16, 0.3, '#D90429');
        spawnFireworkBurst(0.84, 0.3, '#FF2E4D');
      }, 190)
    );

    // Second wave from lower flanks
    timers.push(
      window.setTimeout(() => {
        spawnSideCannon('left', 0.78, secondaryCount, 0.88);
        spawnSideCannon('right', 0.78, secondaryCount, 0.88);
      }, 420)
    );

    // Final crisp accent fireworks
    timers.push(
      window.setTimeout(() => {
        spawnFireworkBurst(0.24, 0.24, '#F59E0B');
        spawnFireworkBurst(0.76, 0.24, '#FFFFFF');
      }, 720)
    );

    let lastTime = performance.now();

    const frame = (now: number) => {
      const dt = Math.min((now - lastTime) / 16.6667, 2);
      lastTime = now;

      ctx.clearRect(0, 0, width, height);

      for (let i = shockwaves.length - 1; i >= 0; i--) {
        const sw = shockwaves[i];
        sw.radius += (sw.maxRadius - sw.radius) * 0.14 * dt;
        sw.alpha -= 0.032 * dt;
        if (sw.alpha <= 0.01) {
          shockwaves.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.globalAlpha = sw.alpha;
        ctx.strokeStyle = sw.color;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(sw.x, sw.y, sw.radius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        const dragFactor = Math.pow(p.drag, dt);
        p.vx *= dragFactor;
        p.vy = p.vy * dragFactor + p.gravity * dt;
        p.wobble += p.wobbleSpeed * dt;
        p.x += (p.vx + Math.sin(p.wobble) * p.wobbleAmp) * dt;
        p.y += p.vy * dt;
        p.rotation += p.rotationSpeed * dt;
        p.alpha -= p.decay * dt;

        if (p.alpha <= 0.01 || p.y > height + 40) {
          particles.splice(i, 1);
          continue;
        }

        ctx.save();
        ctx.globalAlpha = Math.max(0, p.alpha);
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rotation);
        ctx.fillStyle = p.color;

        if (p.shape === 'rect') {
          const flutter = 0.45 + 0.55 * Math.abs(Math.cos(p.wobble));
          ctx.fillRect(-p.size / 2, (-p.size * 0.34 * flutter) / 2, p.size, p.size * 0.55 * flutter + 1.5);
        } else if (p.shape === 'circle') {
          ctx.beginPath();
          ctx.arc(0, 0, p.size * 0.38, 0, Math.PI * 2);
          ctx.fill();
        } else if (p.shape === 'diamond') {
          const d = p.size * 0.52;
          ctx.beginPath();
          ctx.moveTo(0, -d);
          ctx.lineTo(d * 0.72, 0);
          ctx.lineTo(0, d);
          ctx.lineTo(-d * 0.72, 0);
          ctx.closePath();
          ctx.fill();
        } else {
          // Elongated firework spark aligned with velocity
          const speed = Math.hypot(p.vx, p.vy);
          const angle = Math.atan2(p.vy, p.vx);
          ctx.rotate(angle - p.rotation);
          const len = Math.max(p.size, Math.min(18, speed * 2.1));
          ctx.shadowColor = p.color;
          ctx.shadowBlur = 8;
          ctx.fillRect(-len, -p.size * 0.32, len, p.size * 0.64);
        }

        ctx.restore();
      }

      if (particles.length > 0 || shockwaves.length > 0) {
        rafId = window.requestAnimationFrame(frame);
      } else {
        ctx.clearRect(0, 0, width, height);
      }
    };

    rafId = window.requestAnimationFrame(frame);

    return () => {
      timers.forEach((id) => window.clearTimeout(id));
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      ctx.clearRect(0, 0, width, height);
    };
  }, [active]);

  if (!active) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="fixed inset-0 z-[75] pointer-events-none select-none"
    />
  );
}

interface OrderCompletionSuccessModalProps {
  open: boolean;
  productType: string | null | undefined;
  orderRef?: string | null;
  onDone: () => void;
}

const SPARK_DOTS = [
  { x: -52, y: -32, size: 5, delay: 0.28, color: '#FFFFFF' },
  { x: 54, y: -28, size: 6, delay: 0.32, color: '#FF2E4D' },
  { x: -58, y: 18, size: 4, delay: 0.36, color: '#FDE68A' },
  { x: 56, y: 24, size: 5, delay: 0.3, color: '#FFFFFF' },
  { x: 0, y: -58, size: 5, delay: 0.26, color: '#FF2E4D' },
  { x: -34, y: -52, size: 4, delay: 0.38, color: '#FDE68A' },
  { x: 36, y: -50, size: 4, delay: 0.34, color: '#FCA5A5' },
];

export function OrderCompletionSuccessModal({
  open,
  productType,
  orderRef = null,
  onDone,
}: OrderCompletionSuccessModalProps) {
  const category = resolveDeliverySuccessCategory(productType);
  const copy = DELIVERY_SUCCESS_COPY[category];

  return (
    <>
      <DualSideCelebrationCanvas active={open} />

      <CenteredOrderModal
        open={open}
        onClose={onDone}
        zIndexClass="z-[70]"
        maxWidthClass="max-w-[400px]"
        backdropClassName="bg-black/80 backdrop-blur-md"
        panelClassName="!bg-[#0B0F17] !border-white/[0.14] !rounded-3xl !shadow-[0_32px_90px_rgba(0,0,0,0.82),0_0_0_1px_rgba(217,4,41,0.22),0_0_72px_rgba(217,4,41,0.2)]"
        ariaLabelledBy="somplay-order-completion-title"
      >
        <div className="relative overflow-hidden px-6 pt-6 pb-7 sm:px-8 sm:pt-7 sm:pb-8 text-center text-white">
          {/* Top crimson edge highlight */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-transparent via-[#FF2E4D] to-transparent"
          />

          {/* Ambient dark gaming radial lighting */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-20 left-1/2 -translate-x-1/2 w-[320px] h-[220px] rounded-full bg-[radial-gradient(ellipse_at_center,rgba(217,4,41,0.34)_0%,rgba(217,4,41,0.12)_42%,transparent_72%)]"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_100%,rgba(255,255,255,0.04)_0%,transparent_55%)]"
          />

          {/* Close icon button */}
          <button
            type="button"
            onClick={onDone}
            aria-label="Close"
            className="absolute top-3.5 right-3.5 z-20 min-h-[36px] min-w-[36px] rounded-full text-white/50 hover:text-white hover:bg-white/[0.08] flex items-center justify-center transition-colors"
          >
            <X className="w-4 h-4" />
          </button>

          <div className="relative z-10 flex flex-col items-center">
            {/* Large Animated Success Checkmark */}
            <div className="relative mt-2 mb-6 w-28 h-28 flex items-center justify-center">
              {/* Outer pulse rings */}
              <motion.span
                aria-hidden="true"
                initial={{ scale: 0.72, opacity: 0.7 }}
                animate={{ scale: 1.52, opacity: 0 }}
                transition={{
                  duration: 1.25,
                  ease: [0.16, 1, 0.3, 1],
                  delay: 0.12,
                }}
                className="pointer-events-none absolute inset-2 rounded-full border border-[#FF2E4D]/70"
              />
              <motion.span
                aria-hidden="true"
                initial={{ scale: 0.8, opacity: 0.5 }}
                animate={{ scale: 1.32, opacity: 0 }}
                transition={{
                  duration: 1.15,
                  ease: [0.16, 1, 0.3, 1],
                  delay: 0.28,
                }}
                className="pointer-events-none absolute inset-2 rounded-full border border-white/50"
              />

              {/* Subtle radiating micro-sparks */}
              {SPARK_DOTS.map((dot, idx) => (
                <motion.span
                  key={idx}
                  aria-hidden="true"
                  initial={{ scale: 0, x: 0, y: 0, opacity: 0 }}
                  animate={{
                    scale: [0, 1.2, 0.4],
                    x: dot.x,
                    y: dot.y,
                    opacity: [0, 1, 0],
                  }}
                  transition={{
                    duration: 0.85,
                    delay: dot.delay,
                    ease: [0.16, 1, 0.3, 1],
                  }}
                  style={{
                    width: dot.size,
                    height: dot.size,
                    backgroundColor: dot.color,
                    boxShadow: `0 0 10px ${dot.color}`,
                  }}
                  className="pointer-events-none absolute rounded-full"
                />
              ))}

              {/* Main emblem disc */}
              <motion.div
                initial={{ scale: 0.45, opacity: 0, rotate: -14 }}
                animate={{ scale: 1, opacity: 1, rotate: 0 }}
                transition={{
                  type: 'spring',
                  stiffness: 340,
                  damping: 20,
                  mass: 0.85,
                }}
                className="relative w-24 h-24 rounded-full bg-gradient-to-br from-[#FF2E4D] via-[#D90429] to-[#8F021B] p-[2px] shadow-[0_0_40px_rgba(217,4,41,0.58),0_12px_30px_rgba(0,0,0,0.55)]"
              >
                <div className="w-full h-full rounded-full bg-gradient-to-b from-[#E5092F] via-[#C80425] to-[#890218] flex items-center justify-center relative overflow-hidden">
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/25 to-transparent"
                  />
                  <svg
                    viewBox="0 0 64 64"
                    className="w-12 h-12 relative z-10 overflow-visible"
                    fill="none"
                    aria-hidden="true"
                  >
                    <motion.path
                      d="M17 33.5L27.5 44L47.5 21"
                      stroke="#FFFFFF"
                      strokeWidth="6.25"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      initial={{ pathLength: 0, opacity: 0 }}
                      animate={{ pathLength: 1, opacity: 1 }}
                      transition={{
                        pathLength: {
                          duration: 0.48,
                          delay: 0.18,
                          ease: [0.22, 1, 0.36, 1],
                        },
                        opacity: { duration: 0.1, delay: 0.16 },
                      }}
                    />
                  </svg>
                </div>
              </motion.div>
            </div>

            {/* Title & Copy */}
            <motion.h2
              id="somplay-order-completion-title"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.38, delay: 0.22, ease: [0.16, 1, 0.3, 1] }}
              className="font-display text-3xl sm:text-[34px] font-extrabold tracking-tight text-white leading-tight drop-shadow-[0_2px_18px_rgba(255,255,255,0.14)]"
            >
              {copy.title}
            </motion.h2>

            <motion.p
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.38, delay: 0.3, ease: [0.16, 1, 0.3, 1] }}
              className="mt-3 text-[15px] sm:text-base font-semibold text-white/95 leading-relaxed max-w-[310px]"
            >
              {copy.mainMessage}
            </motion.p>

            <motion.p
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.38, delay: 0.36, ease: [0.16, 1, 0.3, 1] }}
              className="mt-2 text-sm text-[#CBD5E1] leading-relaxed max-w-[300px]"
            >
              {copy.supportingMessage}
            </motion.p>

            {orderRef && (
              <motion.p
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.32, delay: 0.42 }}
                className="mt-4 inline-flex items-center px-3 py-1 rounded-full bg-white/[0.06] border border-white/[0.1] text-[11px] font-mono font-medium text-white/70 tabular-nums"
              >
                Order {orderRef}
              </motion.p>
            )}

            {/* Primary Done Action */}
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.38, delay: 0.42, ease: [0.16, 1, 0.3, 1] }}
              className="w-full mt-7"
            >
              <motion.button
                type="button"
                onClick={onDone}
                whileHover={{ scale: 1.015 }}
                whileTap={{ scale: 0.985 }}
                className="w-full min-h-[48px] rounded-full bg-[#D90429] hover:bg-[#B80322] active:bg-[#9E021D] text-white font-display font-bold text-sm tracking-wide shadow-[0_10px_28px_rgba(217,4,41,0.42),inset_0_1px_0_rgba(255,255,255,0.22)] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white/80 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0B0F17]"
              >
                Done
              </motion.button>
            </motion.div>
          </div>
        </div>
      </CenteredOrderModal>
    </>
  );
}
