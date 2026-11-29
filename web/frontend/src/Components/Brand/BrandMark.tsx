export interface BrandMarkProps {
  size?: number;
}

export function BrandMark({ size = 29 }: BrandMarkProps) {
  return (
    <span className="brand-mark">
      <img
        src="/brand/mark-dark.svg"
        alt=""
        aria-hidden="true"
        width={size}
        height={size}
        decoding="async"
        style={{ display: "block", flex: "0 0 auto", width: size, height: size }}
      />
    </span>
  );
}
