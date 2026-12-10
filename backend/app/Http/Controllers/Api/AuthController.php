<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Tenant;
use App\Models\User;
use App\Services\CompanySetupService;
use App\Support\Gstin;
use App\Support\IndianStates;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Validation\Rule;
use Illuminate\Validation\Rules\Password;
use Illuminate\Validation\ValidationException;

class AuthController extends Controller
{
    /** One-step sign-up: creates the account (tenant), the owner and the first company. */
    public function register(Request $request, CompanySetupService $setup)
    {
        $data = $request->validate([
            'name' => 'required|string|max:100',
            'email' => 'required|email|max:150|unique:users,email',
            'phone' => 'nullable|string|max:20',
            'password' => ['required', Password::min(8)],
            'business_name' => 'required|string|max:150',
            'gstin' => ['nullable', 'string', 'size:15', function ($attr, $value, $fail) {
                if ($value && ! Gstin::isValid($value)) {
                    $fail('This GSTIN does not look valid. Please check it.');
                }
            }],
            'state_code' => ['required_without:gstin', 'nullable', Rule::in(array_keys(IndianStates::STATES))],
        ]);

        [$user, $company] = DB::transaction(function () use ($data, $setup) {
            $tenant = Tenant::create(['name' => $data['business_name'], 'plan' => 'trial', 'trial_ends_at' => now()->addDays(14)]);
            $user = User::create([
                'tenant_id' => $tenant->id, 'name' => $data['name'], 'email' => $data['email'],
                'phone' => $data['phone'] ?? null, 'password' => $data['password'],
            ]);
            $gstin = isset($data['gstin']) ? strtoupper($data['gstin']) : null;
            $company = $setup->create($user, [
                'name' => $data['business_name'],
                'gstin' => $gstin,
                'pan' => $gstin ? Gstin::pan($gstin) : null,
                'gst_type' => $gstin ? 'regular' : 'unregistered',
                'state_code' => $gstin ? Gstin::stateCode($gstin) : $data['state_code'],
                'phone' => $data['phone'] ?? null,
                'email' => $data['email'],
            ]);

            return [$user, $company];
        });

        return response()->json([
            'token' => $user->createToken('web')->plainTextToken,
            'user' => $user,
            'companies' => $user->companies()->get(),
            'company_id' => $company->id,
        ], 201);
    }

    public function login(Request $request)
    {
        $data = $request->validate(['email' => 'required|email', 'password' => 'required', 'device' => 'nullable|string|max:50']);
        $user = User::where('email', $data['email'])->first();

        if (! $user || ! Hash::check($data['password'], $user->password)) {
            throw ValidationException::withMessages(['email' => 'Email or password is wrong.']);
        }

        return response()->json([
            'token' => $user->createToken($data['device'] ?? 'web')->plainTextToken,
            'user' => $user,
            'companies' => $user->companies()->get(),
        ]);
    }

    public function me(Request $request)
    {
        $user = $request->user()->load('tenant');

        return response()->json(['user' => $user, 'companies' => $user->companies()->get()]);
    }

    public function password(Request $request)
    {
        $data = $request->validate([
            'current_password' => 'required|string',
            'password' => ['required', 'confirmed', Password::min(8)],
        ]);
        $user = $request->user();
        abort_if(str_starts_with((string) $user->currentAccessToken()?->name, 'admin-view:'), 403, 'The password cannot be changed while the master admin is viewing this account.');
        if (! Hash::check($data['current_password'], $user->password)) {
            throw ValidationException::withMessages(['current_password' => 'Current password is wrong.']);
        }
        $user->update(['password' => $data['password']]);
        // log out every other device
        $user->tokens()->where('id', '!=', $user->currentAccessToken()?->id)->delete();

        return ['changed' => true];
    }

    public function logout(Request $request)
    {
        $request->user()->currentAccessToken()?->delete();

        return response()->noContent();
    }
}
