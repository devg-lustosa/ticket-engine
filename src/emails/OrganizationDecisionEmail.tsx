import { Body, Button, Container, Head, Heading, Html, Section, Text } from "@react-email/components";
import * as React from "react";

export interface OrganizationDecisionEmailProps {
  recipientName: string;
  organizationName: string;
  approved: boolean;
  /** Motivo informado pelo administrador na recusa. */
  reason?: string | null;
  /** Link para a Gestão (aprovado) ou para um novo pedido (recusado). */
  actionUrl: string;
}

export const OrganizationDecisionEmail = ({ recipientName, organizationName, approved, reason, actionUrl }: OrganizationDecisionEmailProps) => (
  <Html lang="pt-BR">
    <Head />
    <Body style={{ fontFamily: "sans-serif", backgroundColor: "#f5f5f4", padding: "20px 0" }}>
      <Container style={{ backgroundColor: "#ffffff", border: "1px solid #e7e5e4", borderTop: "4px solid #facc15", borderRadius: "8px", padding: "40px", maxWidth: "600px", margin: "0 auto" }}>
        <Heading style={{ color: "#333", fontSize: "24px", textAlign: "center", marginBottom: "20px" }}>
          {approved ? "Seu cadastro de organizador foi aprovado" : "Seu pedido de organizador não foi aprovado"}
        </Heading>
        <Text style={{ fontSize: "16px", color: "#555" }}>Olá, <strong>{recipientName}</strong>,</Text>
        {approved ? (
          <Text style={{ fontSize: "16px", color: "#555" }}>
            A organização <strong>{organizationName}</strong> está ativa na plataforma e você é o organizador dela. Já dá para criar o primeiro evento, cadastrar os lotes e montar a equipe da portaria.
          </Text>
        ) : (
          <>
            <Text style={{ fontSize: "16px", color: "#555" }}>
              Analisamos o pedido da organização <strong>{organizationName}</strong> e, por enquanto, ele não foi aprovado.
            </Text>
            {reason && (
              <Section style={{ backgroundColor: "#f9f9f9", padding: "16px 20px", borderRadius: "8px", margin: "16px 0" }}>
                <Text style={{ fontSize: "14px", color: "#666", margin: 0 }}>{`Motivo: ${reason}`}</Text>
              </Section>
            )}
            <Text style={{ fontSize: "16px", color: "#555" }}>Se puder corrigir o que foi apontado, envie um novo pedido.</Text>
          </>
        )}
        <Section style={{ textAlign: "center", margin: "30px 0" }}>
          <Button href={actionUrl} style={{ backgroundColor: "#facc15", color: "#111", fontWeight: "bold", padding: "12px 24px", borderRadius: "8px", textDecoration: "none" }}>
            {approved ? "Abrir a Gestão" : "Enviar novo pedido"}
          </Button>
        </Section>
        <Text style={{ fontSize: "14px", color: "#888", textAlign: "center", marginTop: "40px" }}>Equipe Ticket Engine</Text>
      </Container>
    </Body>
  </Html>
);

export default OrganizationDecisionEmail;
