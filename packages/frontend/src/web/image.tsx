/* eslint-disable @next/next/no-img-element -- Standalone Web has no Next image server. */
import type { ImgHTMLAttributes } from 'react';

type ImageProps = ImgHTMLAttributes<HTMLImageElement> & {
  fill?: boolean;
  priority?: boolean;
  unoptimized?: boolean;
  quality?: number;
};
export default function Image({
  fill,
  priority,
  unoptimized: _unoptimized,
  quality: _quality,
  style,
  ...props
}: ImageProps) {
  // Assets already have signed/CDN URLs; the standalone Web build has no Next image server.
  return (
    <img
      {...props}
      alt={props.alt ?? ''}
      loading={priority ? 'eager' : (props.loading ?? 'lazy')}
      style={
        fill ? { position: 'absolute', inset: 0, width: '100%', height: '100%', ...style } : style
      }
    />
  );
}
