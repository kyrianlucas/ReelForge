import Link from "next/link";
import { AuthScreen } from "@/components/auth-screen";

export default function NotFound() {
  return (
    <AuthScreen title="This scene was cut" intro="The page you're after doesn't exist or has moved.">
      <Link href="/" className="button-primary">
        Go to the home page
      </Link>
    </AuthScreen>
  );
}
