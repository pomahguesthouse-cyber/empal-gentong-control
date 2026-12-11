import { createFileRoute } from "@tanstack/react-router";
import { Database } from "lucide-react";

import { PageHeader } from "@/components/common/page-header";
import { Card, CardContent } from "@/components/ui/card";

// Halaman ini hanya berisi di aplikasi MAREM FLOW versi Windows (server cabang
// lokal): saat build desktop, isinya diganti desktop/web/kelola-data.tsx.
export const Route = createFileRoute("/database")({
  head: () => ({
    meta: [{ title: "Manajemen database — MAREM FLOW" }],
  }),
  component: HalamanDatabase,
});

function HalamanDatabase() {
  return (
    <div className="space-y-6">
      <PageHeader title="Manajemen database" />
      <Card>
        <CardContent className="flex items-center gap-3 py-8 text-muted-foreground">
          <Database className="size-5" />
          Manajemen database tersedia di aplikasi MAREM FLOW versi Windows (server cabang).
        </CardContent>
      </Card>
    </div>
  );
}
