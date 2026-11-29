export interface BrandMarkProps {
  size?: number;
}

export function BrandMark({ size = 36 }: BrandMarkProps) {
  return (
    <span className="brand-mark" style={{ width: size * 4, height: size, border: 0, background: "transparent" }}>
      <img
        src="/brand/lemegeton-garden.gif"
        alt="Lemegeton"
        width={size * 4}
        height={size}
        decoding="async"
        style={{ display: "block", width: "100%", height: "100%", objectFit: "contain" }}
      />
    </span>
  );
}
