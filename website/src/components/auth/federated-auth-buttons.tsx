import { Button } from "@/components/ui/button";
import { FEDERATED_PROVIDERS, type FederatedProvider } from "@/lib/auth/federated-sign-in";
import { AUTH_SECONDARY_BUTTON_CLASS } from "./auth-card-styles";

export function FederatedAuthButtons({
  action,
  disabled,
  onSelect,
}: {
  action: "Sign in" | "Sign up";
  disabled: boolean;
  onSelect: (provider: FederatedProvider) => void;
}) {
  return (
    <div className="mt-4 grid grid-cols-1 gap-2 min-[420px]:grid-cols-2">
      {(["google", "apple"] as const).map((provider) => (
        <Button
          key={provider}
          type="button"
          variant="outline"
          className={AUTH_SECONDARY_BUTTON_CLASS}
          disabled={disabled}
          onClick={() => onSelect(provider)}
        >
          {action} with {FEDERATED_PROVIDERS[provider]}
        </Button>
      ))}
    </div>
  );
}
