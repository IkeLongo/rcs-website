import React from "react";
import { EmailFooter } from "../layout/footer";

type PrivateFeedbackSubmissionEmailProps = {
  firstName: string;
  lastName: string;
  email?: string | null;
  rating?: number | null;
  message: string;
  submittedAt: string;
};

export function PrivateFeedbackSubmissionEmail({
  firstName,
  lastName,
  email,
  rating,
  message,
  submittedAt,
}: PrivateFeedbackSubmissionEmailProps) {
  return (
    <div style={{ margin: 0, padding: 0, background: "#f6f7fb" }}>
      <table role="presentation" cellPadding={0} cellSpacing={0} border={0} width="100%" style={{ background: "#f6f7fb", padding: "28px 0" }}>
        <tbody>
          <tr>
            <td align="center">
              <table role="presentation" cellPadding={0} cellSpacing={0} border={0} width="600" style={{ width: "100%", maxWidth: 600 }}>
                <tbody>
                  <tr>
                    <td style={{ padding: "0 14px" }}>
                      <table role="presentation" cellPadding={0} cellSpacing={0} border={0} width="100%" style={{ background: "#fff", border: "1px solid #e5e7eb", borderRadius: 24, overflow: "hidden" }}>
                        <tbody>
                          <tr>
                            <td style={{ padding: "16px 18px", background: "#091a33" }}>
                              <div style={{ fontFamily: "Arial, sans-serif", color: "#fff", fontWeight: 700, fontSize: 16, letterSpacing: "0.2px", textAlign: "center" }}>
                                <img src="https://rivercitycreatives.com/logo-rivercity-creatives-horizontal-green-white.png" alt="RiverCity Creatives Logo" style={{ maxWidth: 180, width: "100%", height: "auto", display: "inline-block" }} />
                              </div>
                            </td>
                          </tr>
                          <tr>
                            <td style={{ padding: "22px 18px", background: "#fff" }}>
                              <div style={{ fontFamily: "Source Sans 3, Arial, sans-serif", color: "#111827", lineHeight: 1.6 }}>
                                <h2 style={{ fontFamily: "Maven Pro, Arial, sans-serif", margin: "0 0 10px 0", fontSize: 22, color: "#091a33", lineHeight: 1.25 }}>
                                  New Private Feedback
                                </h2>
                                <p style={{ margin: "0 0 12px 0", fontSize: 15 }}>
                                  A customer has submitted feedback through your RiverCity Creatives website.
                                </p>
                                <table role="presentation" cellPadding={0} cellSpacing={0} border={0} width="100%" style={{ marginTop: 14, background: "#f9fafb", border: "1px solid #e5e7eb", borderRadius: 18 }}>
                                  <tbody>
                                    <tr>
                                      <td style={{ padding: 16 }}>
                                        <div style={{ fontFamily: "Maven Pro, Arial, sans-serif", fontSize: 14, fontWeight: 800, color: "#091a33", marginBottom: 8 }}>
                                          Customer Details
                                        </div>
                                        <div style={{ fontFamily: "Source Sans 3, Arial, sans-serif", fontSize: 15, color: "#111827", marginBottom: 6, overflowWrap: "anywhere" }}>
                                          <strong>First name:</strong> {firstName}
                                        </div>
                                        <div style={{ fontFamily: "Source Sans 3, Arial, sans-serif", fontSize: 15, color: "#111827", marginBottom: 6, overflowWrap: "anywhere" }}>
                                          <strong>Last name:</strong> {lastName}
                                        </div>
                                        <div style={{ fontFamily: "Source Sans 3, Arial, sans-serif", fontSize: 15, color: "#111827", marginBottom: 6, overflowWrap: "anywhere" }}>
                                          <strong>Email:</strong> {email?.trim() || "Not provided"}
                                        </div>
                                        <div style={{ fontFamily: "Source Sans 3, Arial, sans-serif", fontSize: 15, color: "#111827", marginBottom: 6 }}>
                                          <strong>Rating (out of 5):</strong> {rating ?? "Not provided"}
                                        </div>
                                        <div style={{ fontFamily: "Source Sans 3, Arial, sans-serif", fontSize: 15, color: "#111827", marginBottom: 6 }}>
                                          <strong>Submitted:</strong> {submittedAt}
                                        </div>
                                      </td>
                                    </tr>
                                  </tbody>
                                </table>
                                <table role="presentation" cellPadding={0} cellSpacing={0} border={0} width="100%" style={{ marginTop: 14, background: "#fff", border: "1px solid #e5e7eb", borderRadius: 18 }}>
                                  <tbody>
                                    <tr>
                                      <td style={{ padding: 16 }}>
                                        <div style={{ fontFamily: "Maven Pro, Arial, sans-serif", fontSize: 14, fontWeight: 800, color: "#091a33", marginBottom: 8 }}>
                                          Feedback Message
                                        </div>
                                        <div style={{ fontFamily: "Source Sans 3, Arial, sans-serif", fontSize: 15, color: "#111827", background: "#f6f7fb", borderRadius: 8, padding: 12, overflowWrap: "anywhere" }}>
                                          {message.split(/\r?\n/).map((line, index) => (
                                            <React.Fragment key={index}>
                                              {index > 0 && <br />}
                                              {line}
                                            </React.Fragment>
                                          ))}
                                        </div>
                                      </td>
                                    </tr>
                                  </tbody>
                                </table>
                                <p style={{ margin: "18px 0 0", fontSize: 15 }}>
                                  Please review the feedback and follow up as appropriate.
                                </p>
                                <EmailFooter />
                                <div style={{ marginTop: 22, fontFamily: "Source Sans 3, Arial, sans-serif", fontSize: 11, color: "#6b7280" }}>
                                  You&apos;re receiving this email because someone submitted private feedback on your website.
                                </div>
                              </div>
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    </td>
                  </tr>
                </tbody>
              </table>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
