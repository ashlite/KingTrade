<script lang="ts">
	import {
		Crown,
		Mail,
		Lock,
		UserRound,
		LoaderCircle,
		TriangleAlert,
		CircleCheck,
		KeyRound,
		ShieldCheck,
		History,
		ArrowLeft,
		UserPlus,
		Bot,
		LineChart
	} from '@lucide/svelte';
	import { authStore } from '#lib/auth.svelte.ts';
	import { APP_VERSION } from '#lib/changelog.ts';
	import { openChangelog } from '#lib/changelog.svelte.ts';

	type Mode = 'login' | 'register' | 'reset';

	let mode = $state<Mode>('login');
	let name = $state('');
	let email = $state('');
	let password = $state('');
	let error = $state<string | null>(null);
	let info = $state<string | null>(null);

	function switchMode(next: Mode) {
		mode = next;
		error = null;
		info = null;
	}

	async function handleSubmit(event: SubmitEvent) {
		event.preventDefault();
		error = null;
		info = null;

		const cleanEmail = email.trim();
		if (!cleanEmail) {
			error = 'Email is required.';
			return;
		}

		if (mode === 'reset') {
			const result = await authStore.sendPasswordReset(cleanEmail);
			if (result.ok) {
				info = `A password reset link has been sent to ${cleanEmail}. Check your inbox or spam folder.`;
			} else {
				error = result.error ?? 'Failed to send the password reset email.';
			}
			return;
		}

		if (!password) {
			error = 'Password is required.';
			return;
		}
		if (mode === 'register') {
			if (!name.trim()) {
				error = 'Display name is required.';
				return;
			}
			if (password.length < 6) {
				error = 'Password must be at least 6 characters.';
				return;
			}
		}

		const result =
			mode === 'login'
				? await authStore.signIn(cleanEmail, password)
				: await authStore.signUp(name, cleanEmail, password);
		if (!result.ok) {
			error = result.error ?? 'Authentication failed. Please try again.';
		}
	}

	async function handleGoogle() {
		error = null;
		info = null;
		const result = await authStore.signInWithGoogle();
		if (!result.ok) {
			error = result.error ?? 'Sign-in with Google failed.';
		}
	}
</script>

<div
	class="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#06090e] p-4 text-slate-100 sm:p-6"
>
	<div
		class="pointer-events-none absolute -top-32 -left-24 h-96 w-96 rounded-full bg-purple-600/20 blur-3xl"
	></div>
	<div
		class="pointer-events-none absolute -right-24 -bottom-32 h-96 w-96 rounded-full bg-emerald-500/15 blur-3xl"
	></div>

	<div
		class="relative z-10 grid w-full max-w-4xl overflow-hidden rounded-3xl border border-slate-800/80 bg-[#0b1017] shadow-2xl shadow-black/50 lg:grid-cols-[1.05fr_1fr]"
	>
		<!-- Brand Panel -->
		<div
			class="flex flex-col justify-between gap-6 border-b border-slate-800/80 bg-gradient-to-br from-purple-500/15 via-[#0b1017] to-emerald-500/10 p-6 sm:p-8 lg:border-r lg:border-b-0"
		>
			<div class="flex items-center gap-2.5">
				<div
					class="solana-gradient-bg flex h-9 w-9 items-center justify-center rounded-xl shadow-lg shadow-purple-500/25"
				>
					<Crown class="h-5 w-5 text-[#06090e]" strokeWidth={2.5} />
				</div>
				<div class="leading-none">
					<div class="text-base font-extrabold tracking-tight text-white">KING TRADE</div>
					<div class="mt-1 text-[10px] font-medium tracking-[0.18em] text-slate-400 uppercase">
						Solana Paper Trading Terminal
					</div>
				</div>
			</div>

			<div>
				<span
					class="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-[10px] font-bold tracking-wider text-amber-300 uppercase"
				>
					<Lock class="h-3 w-3" />
					Restricted Access
				</span>
				<h1 class="mt-3 text-xl font-extrabold tracking-tight text-white sm:text-2xl">
					A Solana trading terminal with <span class="solana-gradient-text">controlled access</span>
				</h1>
				<p class="mt-2 text-xs leading-relaxed text-slate-400">
					Sign in with your Firebase account. New accounts must be approved by the Master Admin
					before using the terminal and the AI Trading Room.
				</p>

				<ul class="mt-5 hidden space-y-2.5 lg:block">
					<li class="flex items-center gap-2.5 text-xs text-slate-300">
						<span class="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-slate-800 bg-[#0d131c]">
							<LineChart class="h-3.5 w-3.5 text-emerald-400" />
						</span>
						Real-time Solana markets &amp; candlestick charts in Paper Trading Mode
					</li>
					<li class="flex items-center gap-2.5 text-xs text-slate-300">
						<span class="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-slate-800 bg-[#0d131c]">
							<Bot class="h-3.5 w-3.5 text-purple-300" />
						</span>
						AI Trading Room with 10 OpenRouter modules &amp; risk guardrails
					</li>
					<li class="flex items-center gap-2.5 text-xs text-slate-300">
						<span class="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-slate-800 bg-[#0d131c]">
							<ShieldCheck class="h-3.5 w-3.5 text-sky-400" />
						</span>
						User approval &amp; daily AI quota limits controlled by the Master Admin
					</li>
				</ul>
			</div>

			<div class="flex items-center justify-between gap-2">
				<button
					type="button"
					onclick={openChangelog}
					title="Open the app version & changelog"
					class="flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-800 bg-[#0d131c] px-2.5 py-1.5 font-mono text-[11px] font-bold text-slate-300 transition hover:border-purple-500/45 hover:text-white"
				>
					<History class="h-3.5 w-3.5 text-purple-300" />
					v{APP_VERSION}
				</button>
				<span class="text-[10px] text-slate-500">Paper Trading Mode • No real funds</span>
			</div>
		</div>

		<!-- Form Panel -->
		<div class="p-6 sm:p-8">
			{#if mode === 'reset'}
				<div class="mb-5">
					<div class="flex items-center gap-2">
						<KeyRound class="h-4 w-4 text-purple-300" />
						<h2 class="text-base font-extrabold text-white">Reset Password</h2>
					</div>
					<p class="mt-1 text-xs text-slate-400">
						Enter your registered email. We will send you a link to reset your password.
					</p>
				</div>
			{:else}
				<div class="mb-5 grid grid-cols-2 gap-1 rounded-xl border border-slate-800 bg-[#06090e] p-1">
					<button
						type="button"
						onclick={() => switchMode('login')}
						class="cursor-pointer rounded-lg px-3 py-2 text-xs font-bold transition {mode === 'login'
							? 'bg-[#151e2c] text-white shadow ring-1 ring-purple-500/35'
							: 'text-slate-400 hover:text-slate-200'}"
					>
						Sign in
					</button>
					<button
						type="button"
						onclick={() => switchMode('register')}
						class="cursor-pointer rounded-lg px-3 py-2 text-xs font-bold transition {mode === 'register'
							? 'bg-[#151e2c] text-white shadow ring-1 ring-purple-500/35'
							: 'text-slate-400 hover:text-slate-200'}"
					>
						Register
					</button>
				</div>
				<div class="mb-5">
					<h2 class="text-base font-extrabold text-white">
						{mode === 'login' ? 'Sign in to your account' : 'Create a new account'}
					</h2>
					<p class="mt-1 text-xs text-slate-400">
						{mode === 'login'
							? 'Use the email & password registered in Firebase Authentication.'
							: 'The first user who registers automatically becomes the Master Admin.'}
					</p>
				</div>
			{/if}

			<form onsubmit={handleSubmit} class="space-y-3.5" novalidate>
				{#if mode === 'register'}
					<div>
						<label for="auth-name" class="mb-1 block text-[11px] font-semibold text-slate-300">
							Display Name
						</label>
						<div class="relative">
							<UserRound class="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
							<input
								id="auth-name"
								type="text"
								bind:value={name}
								autocomplete="name"
								placeholder="e.g. Alex Trader"
								class="h-10 w-full rounded-xl border border-slate-800 bg-[#06090e] pr-3 pl-9 text-xs text-slate-100 placeholder:text-slate-600 focus:border-purple-500/60 focus:outline-none"
							/>
						</div>
					</div>
				{/if}

				<div>
					<label for="auth-email" class="mb-1 block text-[11px] font-semibold text-slate-300">
						Email
					</label>
					<div class="relative">
						<Mail class="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
						<input
							id="auth-email"
							type="email"
							bind:value={email}
							autocomplete="email"
							placeholder="name@email.com"
							class="h-10 w-full rounded-xl border border-slate-800 bg-[#06090e] pr-3 pl-9 text-xs text-slate-100 placeholder:text-slate-600 focus:border-purple-500/60 focus:outline-none"
						/>
					</div>
				</div>

				{#if mode !== 'reset'}
					<div>
						<div class="mb-1 flex items-center justify-between">
							<label for="auth-password" class="block text-[11px] font-semibold text-slate-300">
								Password
							</label>
							{#if mode === 'login'}
								<button
									type="button"
									onclick={() => switchMode('reset')}
									class="cursor-pointer text-[10px] font-semibold text-purple-300 hover:text-purple-200"
								>
									Forgot password?
								</button>
							{/if}
						</div>
						<div class="relative">
							<Lock class="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
							<input
								id="auth-password"
								type="password"
								bind:value={password}
								autocomplete={mode === 'login' ? 'current-password' : 'new-password'}
								placeholder={mode === 'login' ? '••••••••' : 'At least 6 characters'}
								class="h-10 w-full rounded-xl border border-slate-800 bg-[#06090e] pr-3 pl-9 text-xs text-slate-100 placeholder:text-slate-600 focus:border-purple-500/60 focus:outline-none"
							/>
						</div>
					</div>
				{/if}

				{#if error}
					<div
						class="flex items-start gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 p-3 text-[11px] leading-relaxed text-rose-200"
						role="alert"
					>
						<TriangleAlert class="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
						<span>{error}</span>
					</div>
				{/if}

				{#if info}
					<div
						class="flex items-start gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3 text-[11px] leading-relaxed text-emerald-200"
						role="status"
					>
						<CircleCheck class="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
						<span>{info}</span>
					</div>
				{/if}

				<button
					type="submit"
					disabled={authStore.actionPending}
					class="solana-gradient-bg flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-xl text-xs font-extrabold text-[#06090e] shadow-lg shadow-emerald-500/10 transition hover:brightness-110 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
				>
					{#if authStore.actionPending}
						<LoaderCircle class="h-4 w-4 animate-spin" />
						<span>Processing...</span>
					{:else if mode === 'login'}
						<Lock class="h-3.5 w-3.5" strokeWidth={2.6} />
						<span>Sign in</span>
					{:else if mode === 'register'}
						<UserPlus class="h-3.5 w-3.5" strokeWidth={2.6} />
						<span>Register Now</span>
					{:else}
						<KeyRound class="h-3.5 w-3.5" strokeWidth={2.6} />
						<span>Send Reset Link</span>
					{/if}
				</button>

				{#if mode === 'reset'}
					<button
						type="button"
						onclick={() => switchMode('login')}
						class="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-slate-800 bg-[#0d131c] py-2.5 text-[11px] font-semibold text-slate-300 transition hover:border-slate-700 hover:text-white"
					>
						<ArrowLeft class="h-3.5 w-3.5" />
						Back to sign in
					</button>
				{:else}
					<div class="flex items-center gap-3 py-0.5">
						<span class="h-px flex-1 bg-slate-800"></span>
						<span class="text-[10px] font-medium tracking-wider text-slate-500 uppercase">or</span>
						<span class="h-px flex-1 bg-slate-800"></span>
					</div>

					<button
						type="button"
						onclick={handleGoogle}
						disabled={authStore.actionPending}
						class="flex h-10 w-full cursor-pointer items-center justify-center gap-2.5 rounded-xl border border-slate-700 bg-[#0d131c] text-xs font-bold text-slate-200 transition hover:border-slate-600 hover:bg-[#121924] disabled:cursor-not-allowed disabled:opacity-60"
					>
						<svg class="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
							<path
								fill="#4285F4"
								d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.76h3.56c2.08-1.92 3.28-4.74 3.28-8.09Z"
							/>
							<path
								fill="#34A853"
								d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.56-2.76c-.98.66-2.24 1.06-3.72 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23Z"
							/>
							<path
								fill="#FBBC05"
								d="M5.84 14.11a6.6 6.6 0 0 1 0-4.22V7.05H2.18a11 11 0 0 0 0 9.9l3.66-2.84Z"
							/>
							<path
								fill="#EA4335"
								d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1A11 11 0 0 0 2.18 7.05l3.66 2.84C6.71 7.31 9.14 5.38 12 5.38Z"
							/>
						</svg>
						<span>Continue with Google</span>
					</button>
				{/if}
			</form>

			<div
				class="mt-5 flex items-start gap-2.5 rounded-xl border border-slate-800/80 bg-[#080d14] p-3 text-[10px] leading-relaxed text-slate-400"
			>
				<ShieldCheck class="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
				<span>
					This app is <strong class="text-slate-200">closed to the public</strong>. New accounts start
					<strong class="text-amber-300">waiting for approval</strong> from the Master Admin. The first
					user who signs in automatically becomes the <strong class="text-purple-300">Master Admin</strong>.
				</span>
			</div>
		</div>
	</div>
</div>
