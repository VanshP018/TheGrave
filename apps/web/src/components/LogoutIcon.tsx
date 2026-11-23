import { motion, useAnimation, type Variants } from 'framer-motion';
import { forwardRef, useImperativeHandle } from 'react';

/*
 * The animated logout icon from lucide-animated (lucide-animated.com/icons/logout, ISC), adapted to this
 * project: framer-motion instead of motion/react, no cn helper, and always driven by its parent through
 * the handle, so the whole button (not just the glyph) starts the arrow.
 */

export interface LogoutIconHandle {
  startAnimation: () => void;
  stopAnimation: () => void;
}

const PATH_VARIANTS: Variants = {
  animate: {
    x: 2,
    translateX: [0, -3, 0],
    transition: { duration: 0.4 },
  },
};

export const LogoutIcon = forwardRef<LogoutIconHandle, { size?: number; className?: string }>(
  ({ size = 18, className }, ref) => {
    const controls = useAnimation();
    useImperativeHandle(ref, () => ({
      startAnimation: () => void controls.start('animate'),
      stopAnimation: () => void controls.start('normal'),
    }));
    return (
      <svg
        aria-hidden
        className={className}
        fill="none"
        height={size}
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="2"
        viewBox="0 0 24 24"
        width={size}
      >
        <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
        <motion.polyline animate={controls} points="16 17 21 12 16 7" variants={PATH_VARIANTS} />
        <motion.line animate={controls} variants={PATH_VARIANTS} x1="21" x2="9" y1="12" y2="12" />
      </svg>
    );
  },
);
LogoutIcon.displayName = 'LogoutIcon';
