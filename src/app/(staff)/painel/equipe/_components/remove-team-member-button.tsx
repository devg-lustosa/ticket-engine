"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Trash2 } from "lucide-react";

export function RemoveTeamMemberButton({ userId, organizationId }: { userId: string; organizationId: string }) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);

  const handleRemove = async () => {
    if (!confirm("Tem certeza que deseja remover este membro da equipe desta organização?")) return;

    setLoading(true);
    try {
      const res = await fetch(`/api/painel/equipe?userId=${userId}&organizationId=${organizationId}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Erro ao remover membro");
      router.refresh();
    } catch (error) {
      alert("Erro ao remover membro da equipe.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <button
      onClick={handleRemove}
      disabled={loading}
      className="p-2 text-gray-400 hover:text-red-400 hover:bg-red-500/10 rounded-lg transition-colors disabled:opacity-50"
      data-tooltip="Remover da equipe" aria-label="Remover da equipe"
    >
      {loading ? <Loader2 size={16} className="animate-spin" /> : <Trash2 size={16} />}
    </button>
  );
}
