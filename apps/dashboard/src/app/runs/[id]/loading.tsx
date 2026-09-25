import { Skeleton } from "@/components/ui/primitives";

export default function Loading() {
  return (
    <div className="space-y-6" aria-busy="true">
      <Skeleton className="h-6 w-32" />
      <Skeleton className="h-64 rounded-[20px]" />
      <div className="grid gap-3 lg:grid-cols-5">
        {Array.from({ length: 5 }, (_, i) => (
          <Skeleton key={i} className="h-56 rounded-[20px]" />
        ))}
      </div>
      <Skeleton className="h-96 rounded-[20px]" />
    </div>
  );
}
