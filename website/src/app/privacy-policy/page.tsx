import { PrivacyPolicyDocument, policyMetadata } from "./document";
import { PRIVACY_POLICIES } from "./policies";

export const metadata = policyMetadata(PRIVACY_POLICIES[0]);

export default function PrivacyPolicyPage() {
  return <PrivacyPolicyDocument policy={PRIVACY_POLICIES[0]} />;
}
