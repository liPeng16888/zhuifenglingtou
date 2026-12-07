"use client";

import React, { useId } from "react";

interface BrandLogoProps {
  size?: number;
  className?: string;
}

/**
 * 「追风灵投」品牌矢量 Logo（方案三：御风复利 · 蓝金定投飞轮）
 * 深海午夜蓝底色 + 银青色御风复利环 + 破圈向上的香槟金色趋势箭头
 */
export function BrandLogo({ size = 38, className = "" }: BrandLogoProps) {
  const uid = useId().replace(/:/g, "");
  const bgId = `zf-bg-${uid}`;
  const windId = `zf-wind-${uid}`;
  const innerId = `zf-inner-${uid}`;
  const goldId = `zf-gold-${uid}`;
  const goldDarkId = `zf-gold-dark-${uid}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label="追风灵投 Logo"
    >
      <defs>
        <linearGradient id={bgId} x1="6" y1="4" x2="58" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#172546" />
          <stop offset="55%" stopColor="#0E1A36" />
          <stop offset="100%" stopColor="#091124" />
        </linearGradient>

        <linearGradient id={windId} x1="12" y1="48" x2="48" y2="14" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#38BDF8" />
          <stop offset="48%" stopColor="#BAE6FD" />
          <stop offset="100%" stopColor="#F8FAFC" />
        </linearGradient>

        <linearGradient id={innerId} x1="16" y1="44" x2="49" y2="16" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#38BDF8" />
          <stop offset="42%" stopColor="#E0F2FE" />
          <stop offset="76%" stopColor="#FDE68A" />
          <stop offset="100%" stopColor="#F59E0B" />
        </linearGradient>

        <linearGradient id={goldId} x1="38" y1="28" x2="52" y2="14" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FDE68A" />
          <stop offset="60%" stopColor="#FBBF24" />
          <stop offset="100%" stopColor="#F59E0B" />
        </linearGradient>

        <linearGradient id={goldDarkId} x1="42" y1="26" x2="52" y2="15" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#D97706" />
          <stop offset="100%" stopColor="#F59E0B" />
        </linearGradient>
      </defs>

      {/* 深海午夜蓝圆角底板 */}
      <rect x="1" y="1" width="62" height="62" rx="16" fill={`url(#${bgId})`} />
      <rect
        x="1.5"
        y="1.5"
        width="61"
        height="61"
        rx="15.5"
        stroke="white"
        strokeOpacity="0.12"
        strokeWidth="1"
      />

      {/* 外层灵动御风流线弧（复利飞轮外环） */}
      <path
        d="M39.5 14.5C33.5 11.8 25.8 12.6 20.3 17.1C12.5 23.4 11.4 35.1 17.8 43.2C24.2 51.3 36.2 52.6 44.3 46.1C48.8 42.5 51.2 37.2 51.4 31.8"
        stroke={`url(#${windId})`}
        strokeWidth="2.4"
        strokeLinecap="round"
        opacity="0.92"
      />

      {/* 内圈风弧（呼应周期定投再平衡） */}
      <path
        d="M37.5 19.6C32.4 17.4 26.2 18.8 22.8 23.2C18.8 28.4 19.6 36 24.7 40.3C29.8 44.6 37.8 44.2 42.3 39.1C44.5 36.6 45.6 33.4 45.5 30.2"
        stroke={`url(#${windId})`}
        strokeWidth="3.6"
        strokeLinecap="round"
        opacity="0.88"
      />

      {/* 破圈而上的追风趋势主弧（由银青渐变为香槟金） */}
      <path
        d="M16.2 35.8C19.8 40.2 26.8 41.2 33.4 36.8C38.8 33.2 43.0 27.6 46.8 21.6"
        stroke={`url(#${innerId})`}
        strokeWidth="4.6"
        strokeLinecap="round"
      />

      {/* 立体切面香槟金上升箭头 */}
      <path
        d="M50.6 15.2L37.4 19.2L44.2 22.8L50.6 15.2Z"
        fill={`url(#${goldId})`}
      />
      <path
        d="M50.6 15.2L44.2 22.8L48.6 28.8L50.6 15.2Z"
        fill={`url(#${goldDarkId})`}
      />
    </svg>
  );
}
