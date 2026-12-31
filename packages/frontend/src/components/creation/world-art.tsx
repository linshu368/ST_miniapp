/** 大世界卡入口的底图：内联矢量，不多发一次图片请求。文字和按钮压在上面，左侧要够暗。 */
export function WorldArt({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 640 150"
      preserveAspectRatio="xMidYMid slice"
      className={className}
      aria-hidden
    >
      <defs>
        <linearGradient id="world-art-sky" x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="#1d3d50" />
          <stop offset=".6" stopColor="#4f7f8c" />
          <stop offset="1" stopColor="#d9ad84" />
        </linearGradient>
        <linearGradient id="world-art-shade" x1="0" y1="0" x2="1" y2="0">
          <stop stopColor="#0e0a0d" stopOpacity=".86" />
          <stop offset=".45" stopColor="#0e0a0d" stopOpacity=".6" />
          <stop offset="1" stopColor="#0e0a0d" stopOpacity=".18" />
        </linearGradient>
      </defs>
      <rect width="640" height="150" fill="url(#world-art-sky)" />
      <circle cx="296" cy="27" r="14" fill="#fdeccb" />
      <g fill="#fff">
        <ellipse cx="300" cy="44" rx="58" ry="6" opacity=".28" />
        <ellipse cx="560" cy="66" rx="74" ry="7" opacity=".26" />
        <ellipse cx="380" cy="132" rx="150" ry="13" opacity=".42" />
        <ellipse cx="590" cy="142" rx="120" ry="13" opacity=".5" />
      </g>
      <path d="M306 76q28 34 40 52 30-16 48-52z" fill="#4a5560" />
      <ellipse cx="350" cy="76" rx="44" ry="8" fill="#6f9a72" />
      <path d="M337 74V56h22v18z" fill="#efe3cf" />
      <path d="M333 57l15-13 15 13z" fill="#a4553f" />
      <path d="M498 90q18 22 27 34 20-11 31-34z" fill="#525e68" />
      <ellipse cx="527" cy="90" rx="29" ry="6" fill="#7fa57c" />
      <path d="M526 88V74m0 0l-7 8m7-8 7 8" stroke="#3f5e50" strokeWidth="4" fill="none" />
      <path d="M412 98l32-6 14 6-14 6z" fill="#e8e1d6" />
      <path d="M432 92V76l12 15z" fill="#f7ead0" />
      <rect width="640" height="150" fill="url(#world-art-shade)" />
    </svg>
  );
}
