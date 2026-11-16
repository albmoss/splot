import { useState, type FormEvent } from "react";
import { ApiError, api } from "../lib/api.ts";
import { CloseIcon } from "./icons.tsx";
import { postHost, useHostTheme } from "./Sticky.tsx";
const ERRORS: Record<string, string> = {
  wrong_password: "Nieprawidłowe hasło.",
  too_many_attempts: "Za dużo prób. Spróbuj ponownie za 15 minut.",
  server_password_not_configured: "Serwer nie ma ustawionego hasła (APP_PASSWORD).",
};

export function Login({ onSignedIn }: { onSignedIn: () => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const sticky = new URLSearchParams(location.search).has("sticky");
  useHostTheme(".login", sticky);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.login(password);
      onSignedIn();
    } catch (err) {
      setError(err instanceof ApiError ? (ERRORS[err.code] ?? "Logowanie nie powiodło się.") : "Brak połączenia z serwerem.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="login">
      {sticky && (
        <header className="sticky-bar" onPointerDown={(event) => event.target === event.currentTarget && postHost({ type: "drag" })}>
          <button type="button" className="sticky-close" aria-label="Zamknij karteczkę" onClick={() => postHost({ type: "close" })}>
            <CloseIcon />
          </button>
        </header>
      )}
      <form className="login-card" onSubmit={submit}>
        <img src="/icon.svg" alt="" width="64" height="64" className="login-icon" />
        <h1>Notatki</h1>
        <input
          type="password"
          name="password"
          autoComplete="current-password"
          placeholder="Hasło"
          aria-label="Hasło"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoFocus
          required
        />
        {error && (
          <p className="login-error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="filled-button" disabled={busy || !password}>
          Zaloguj
        </button>
      </form>
    </main>
  );
}
