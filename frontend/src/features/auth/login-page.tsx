import { useRef, useState } from 'react';
import { usePwaUpdateGuard } from '@/lib/pwa/update';
import { Eye, EyeOff } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { useConnectivity } from '@/hooks/use-connectivity';
import { ApiError } from '@/lib/api/error';
import { useAuth } from '@/stores/auth';
import { login } from './session';
import { loginSchema, type LoginCredentials } from './validation';
import './login.css';

function loginError(error: unknown) {
  if (error instanceof ApiError) {
    if (error.status === 401) return 'Invalid username or password.';
    if (error.status === 429) return 'Too many sign-in attempts. Try again later.';
    if (error.status === 400) return 'Check your username and password.';
    if (error.code === 'TIMEOUT') return 'Sign-in timed out. Try again.';
    if (error.code === 'NETWORK_ERROR') return 'Could not reach the server. Check your connection and try again.';
    if (error.code === 'CACHE_CLEAR_FAILED') return 'Could not clear the previous session. Try again.';
  }
  return 'Sign-in is unavailable. Try again.';
}

export function LoginPage() {
  const { browserOnline } = useConnectivity();
  const notice = useAuth((state) => state.notice);
  const submitting = useRef(false);
  const [showPassword, setShowPassword] = useState(false);
  const [failure, setFailure] = useState('');
  const { register, handleSubmit, resetField, formState: { errors, isSubmitting, isDirty } } = useForm<LoginCredentials>({
    defaultValues: { username: '', password: '' },
    resolver: (values) => {
      const result = loginSchema.safeParse(values);
      if (result.success) return { values: result.data, errors: {} };
      const fields = result.error.flatten().fieldErrors;
      return {
        values: {},
        errors: {
          ...(fields.username && { username: { type: 'validation', message: fields.username[0] } }),
          ...(fields.password && { password: { type: 'validation', message: fields.password[0] } }),
        },
      };
    },
  });
  usePwaUpdateGuard(isDirty || isSubmitting);

  const submit = handleSubmit(async (values) => {
    if (!navigator.onLine) return;
    try {
      await login(values);
    } catch (error) {
      setFailure(loginError(error));
      resetField('password');
    }
  });

  return (
    <main className="login-page">
      <form className="login-form" noValidate onSubmit={(event) => {
        event.preventDefault();
        if (!submitting.current && browserOnline) {
          submitting.current = true;
          setFailure('');
          void submit(event).finally(() => { submitting.current = false; });
        }
      }} aria-busy={isSubmitting}>
        <h1>Maruti Medilife</h1>
        {notice && <p role="status">{notice}</p>}
        {!browserOnline && <p role="status">Connect to the internet to sign in.</p>}
        {failure && <p role="alert">{failure}</p>}
        <div className="login-field">
          <label htmlFor="username">Username</label>
          <input id="username" autoComplete="username" autoCapitalize="none" spellCheck={false}
            aria-invalid={Boolean(errors.username)} aria-describedby={errors.username ? 'username-error' : undefined} {...register('username')} />
          {errors.username && <p id="username-error" role="alert">{errors.username.message}</p>}
        </div>
        <div className="login-field">
          <label htmlFor="password">Password</label>
          <div className="password-control">
            <input id="password" type={showPassword ? 'text' : 'password'} autoComplete="current-password"
              aria-invalid={Boolean(errors.password)} aria-describedby={errors.password ? 'password-error' : undefined} {...register('password')} />
            <button type="button" className="control" aria-label={showPassword ? 'Hide password' : 'Show password'}
              onClick={() => setShowPassword((visible) => !visible)}>
              {showPassword ? <EyeOff aria-hidden="true" size={20} /> : <Eye aria-hidden="true" size={20} />}
            </button>
          </div>
          {errors.password && <p id="password-error" role="alert">{errors.password.message}</p>}
        </div>
        <button type="submit" className="control" disabled={isSubmitting || !browserOnline}>
          {isSubmitting ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </main>
  );
}
