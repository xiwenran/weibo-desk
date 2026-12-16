"use client";

import React, { useState } from "react";

interface BloggerAvatarProps {
  name: string;
  url?: string;
  sizeClass?: string;
}

export function BloggerAvatar({ name, url, sizeClass = "size-6" }: BloggerAvatarProps) {
  const [failed, setFailed] = useState(false);
  if (!url || failed) {
    return (
      <span
        className={`flex ${sizeClass} shrink-0 items-center justify-center rounded-full bg-accent text-3xs font-medium text-primary`}
      >
        {name.slice(0, 1).toUpperCase()}
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={`/api/avatar?url=${encodeURIComponent(url)}`}
      alt={name}
      onError={() => setFailed(true)}
      className={`${sizeClass} shrink-0 rounded-full object-cover`}
    />
  );
}
