import { signOut } from "@/app/login/actions";
import { Button } from "@/components/ui/button";

export function SignOutButton({
  label,
  variant = "secondary",
}: {
  label: string;
  variant?: "secondary" | "link";
}) {
  return (
    <form action={signOut}>
      <Button type="submit" variant={variant}>
        {label}
      </Button>
    </form>
  );
}
