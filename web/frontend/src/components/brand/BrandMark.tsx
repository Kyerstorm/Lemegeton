export interface BrandMarkProps {
  size?: number;
}

export function BrandMark({ size = 36 }: BrandMarkProps) {
  return (
    <span
      className="grid shrink-0 place-items-center overflow-hidden rounded-[12px] border-0 bg-transparent"
      style={{ width: size * 4, height: size }}
    >
      <img
        className="block h-full w-full object-contain"
        src="/brand/lemegeton-garden.gif"
        alt="Lemegeton"
        width={size * 4}
        height={size}
        decoding="async"
      />
    </span>
  );
}
