import Image from "next/image";

export default function Brand() {
  return (
    <div className="brand">
      <Image src="/parcel-pulse.svg" alt="" width={44} height={44} unoptimized />
      StockWeave
    </div>
  );
}
