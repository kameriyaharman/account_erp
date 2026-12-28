<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Partner;
use App\Models\User;
use App\Services\MailService;
use App\Services\PartnerService;
use App\Support\IndianStates;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\Rules\Password;
use Illuminate\Validation\ValidationException;

/**
 * Public side of the partner portal: agreements for sign-up, email OTP, partner registration,
 * and password set / reset links (also used for client invites, so a partner never sees a client's password).
 */
class PartnerAuthController extends Controller
{
    public function __construct(private PartnerService $svc, private MailService $mail) {}

    public function legal()
    {
        return [
            'documents' => $this->svc->currentDocuments()->map->only(['id', 'key', 'title', 'version', 'body', 'updated_at'])->values(),
            'otp_required' => $this->mail->configured(),
        ];
    }

    /** Sends a 6-digit code to the email (sign-up, login 2-step check). */
    public function sendOtp(Request $request)
    {
        $data = $request->validate(['email' => 'required|email|max:150', 'purpose' => 'required|in:signup']);
        if (User::where('email', $data['email'])->exists()) {
            throw ValidationException::withMessages(['email' => 'This email is already registered. Please log in.']);
        }
        abort_unless($this->mail->configured(), 422, 'Email codes are not set up yet. You can sign up without it.');
        self::issueOtp($this->mail, $this->svc, $data['email'], 'signup');

        return ['sent' => true];
    }

    public static function issueOtp(MailService $mail, PartnerService $svc, string $email, string $purpose, string $name = 'there'): void
    {
        $code = (string) random_int(100000, 999999);
        DB::table('partner_otps')->where('email', $email)->where('purpose', $purpose)->delete();
        DB::table('partner_otps')->insert(['email' => $email, 'purpose' => $purpose, 'code_hash' => Hash::make($code), 'expires_at' => now()->addMinutes(10), 'created_at' => now(), 'updated_at' => now()]);
        $mail->send($email, "Your ClearTally code: {$code}", $svc->mailHtml($name, "Your one-time code is {$code}", 'It is valid for 10 minutes. Do not share it with anyone.'));
    }

    public static function checkOtp(string $email, string $purpose, ?string $code): bool
    {
        $row = DB::table('partner_otps')->where('email', $email)->where('purpose', $purpose)->latest('id')->first();
        if (! $row || ! $code || now()->gt($row->expires_at) || $row->attempts >= 5) {
            return false;
        }
        DB::table('partner_otps')->where('id', $row->id)->increment('attempts');
        if (! Hash::check($code, $row->code_hash)) {
            return false;
        }
        DB::table('partner_otps')->where('id', $row->id)->delete();

        return true;
    }

    public function register(Request $request)
    {
        $docs = $this->svc->currentDocuments();
        $data = $request->validate([
            'name' => 'required|string|max:100',
            'firm_name' => 'nullable|string|max:150',
            'mobile' => ['required', 'regex:/^[6-9]\d{9}$/', 'unique:partners,mobile'],
            'email' => 'required|email|max:150|unique:users,email|unique:partners,email',
            'password' => ['required', Password::min(8)],
            'address' => 'required|string|max:300',
            'city' => 'required|string|max:80',
            'state_code' => ['required', Rule::in(array_keys(IndianStates::STATES))],
            'pincode' => ['required', 'regex:/^[1-9]\d{5}$/'],
            'pan' => ['required', 'regex:/^[A-Za-z]{5}\d{4}[A-Za-z]$/'],
            'accepted' => 'required|array',
            'otp' => 'nullable|string|max:6',
        ], [
            'mobile.regex' => 'Enter a 10-digit Indian mobile number.',
            'mobile.unique' => 'A partner with this mobile number already exists.',
            'pincode.regex' => 'Enter a 6-digit PIN code.',
            'pan.regex' => 'PAN looks wrong. Format: ABCDE1234F.',
        ]);
        $missing = $docs->pluck('id')->diff(array_map('intval', $data['accepted']));
        if ($missing->isNotEmpty()) {
            throw ValidationException::withMessages(['accepted' => 'Please read and accept all the agreements.']);
        }
        $pan = strtoupper($data['pan']);
        if (Partner::where('pan_hash', Partner::panHash($pan))->exists()) {
            throw ValidationException::withMessages(['pan' => 'A partner with this PAN already exists.']);
        }
        if (User::where('phone', $data['mobile'])->whereHas('partner')->exists()) {
            throw ValidationException::withMessages(['mobile' => 'A partner with this mobile number already exists.']);
        }
        $verified = false;
        if ($this->mail->configured()) {
            if (! self::checkOtp($data['email'], 'signup', $data['otp'] ?? null)) {
                throw ValidationException::withMessages(['otp' => 'The email code is wrong or expired.']);
            }
            $verified = true;
        }

        $partner = DB::transaction(function () use ($data, $pan, $docs, $verified) {
            $user = User::create(['tenant_id' => null, 'name' => $data['name'], 'email' => $data['email'], 'phone' => $data['mobile'], 'password' => $data['password']]);
            $p = Partner::create([
                'user_id' => $user->id, 'name' => $data['name'], 'firm_name' => $data['firm_name'] ?? null, 'mobile' => $data['mobile'], 'email' => $data['email'],
                'address' => $data['address'], 'city' => $data['city'], 'state_code' => $data['state_code'], 'pincode' => $data['pincode'],
                'pan' => $pan, 'pan_hash' => Partner::panHash($pan), 'status' => 'pending', 'email_verified_at' => $verified ? now() : null,
            ]);
            $p->update(['code' => 'CTP'.str_pad((string) $p->id, 5, '0', STR_PAD_LEFT)]);
            $this->svc->accept($p, $docs);

            return $p;
        });
        $this->svc->log($partner, 'registered', 'Partner signed up');
        $this->svc->notify($partner, 'registration', 'Welcome to the ClearTally Partner Program', "Your partner ID is {$partner->code}. Next step: upload your photo, PAN, Aadhaar and bank proof under KYC & Bank Details. Your account is activated after we approve the KYC.", 'partner_welcome');
        $this->svc->emails()->toAdmin('admin_new_partner', ['name' => $partner->name, 'partner_code' => $partner->code, 'email' => $partner->email, 'mobile' => $partner->mobile,
            'city' => $partner->city, 'admin_url' => $this->svc->emails()->url('/admin/partners/'.$partner->id)]);
        $user = $partner->user;

        return response()->json(['token' => $user->createToken('partner')->plainTextToken, 'user' => $user, 'companies' => [], 'partner' => $partner->fresh()], 201);
    }

    // ---------- set / reset password links ----------

    /** Creates a one-time link token (valid 7 days) and returns the path the user opens. */
    public static function linkFor(User $user): string
    {
        $token = Str::random(48);
        DB::table('password_reset_tokens')->updateOrInsert(['email' => $user->email], ['token' => Hash::make($token), 'created_at' => now()]);

        return '/set-password?email='.urlencode($user->email).'&token='.$token;
    }

    public function forgot(Request $request)
    {
        $data = $request->validate(['email' => 'required|email']);
        abort_unless($this->mail->configured(), 422, 'Password reset by email is not set up yet. Please contact support.');
        $user = User::where('email', $data['email'])->first();
        if ($user) {
            $url = rtrim((string) config('app.url'), '/').self::linkFor($user);
            $this->mail->send($user->email, 'Reset your ClearTally password', $this->svc->mailHtml($user->name, 'Reset your password',
                "Open this link to set a new password (valid for 7 days):\n{$url}\n\nIf you did not ask for this, ignore this mail."));
        }

        return ['sent' => true]; // same answer whether or not the email exists
    }

    public function setPassword(Request $request)
    {
        $data = $request->validate(['email' => 'required|email', 'token' => 'required|string', 'password' => ['required', 'confirmed', Password::min(8)]]);
        $row = DB::table('password_reset_tokens')->where('email', $data['email'])->first();
        if (! $row || ! Hash::check($data['token'], $row->token) || now()->subDays(7)->gt($row->created_at)) {
            throw ValidationException::withMessages(['token' => 'This link is invalid or has expired. Ask for a new one.']);
        }
        $user = User::where('email', $data['email'])->firstOrFail();
        $user->update(['password' => $data['password'], 'email_verified_at' => $user->email_verified_at ?? now()]);
        $user->tokens()->delete();
        DB::table('password_reset_tokens')->where('email', $data['email'])->delete();

        return ['changed' => true];
    }
}
