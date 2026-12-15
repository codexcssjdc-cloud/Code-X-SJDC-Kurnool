// Deploy with: supabase functions deploy send-certificate
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const auth = req.headers.get("Authorization") || "";
    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: auth } },
    });
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError || !user) return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: { ...cors, "Content-Type": "application/json" } });
    const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).single();
    if (profile?.role !== "admin") return new Response(JSON.stringify({ error: "Admin access required" }), { status: 403, headers: { ...cors, "Content-Type": "application/json" } });

    const body = await req.json();
    const { to, studentName, certificateTitle, certificateNo, pdfBase64 } = body;
    if (!to || !pdfBase64 || !certificateNo) throw new Error("Missing recipient or certificate PDF");
    if (typeof pdfBase64 !== "string" || pdfBase64.length > 8_000_000) throw new Error("PDF payload too large");
    const apiKey = Deno.env.get("RESEND_API_KEY");
    const from = Deno.env.get("CERTIFICATE_FROM");
    if (!apiKey || !from) throw new Error("Email provider secrets are not configured");
    const sent = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from, to: [to], subject: `Your CODE-X certificate – ${certificateTitle}`,
        html: `<p>Dear ${escapeHtml(studentName || "Student")},</p><p>Please find your CODE-X certificate attached.</p><p>Certificate ID: <b>${escapeHtml(certificateNo)}</b></p><p>Regards,<br>CODE-X Team</p>`,
        attachments: [{ filename: `${certificateNo}.pdf`, content: pdfBase64 }],
      }),
    });
    const result = await sent.json();
    if (!sent.ok) throw new Error(result.message || "Email provider rejected the message");
    return new Response(JSON.stringify({ success: true, id: result.id }), { headers: { ...cors, "Content-Type": "application/json" } });
  } catch (e) {
    return new Response(JSON.stringify({ error: e.message || "Request failed" }), { status: 400, headers: { ...cors, "Content-Type": "application/json" } });
  }
});
function escapeHtml(s: string) { return String(s).replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]!)); }
