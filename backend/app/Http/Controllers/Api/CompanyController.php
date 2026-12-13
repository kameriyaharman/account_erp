<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Services\CompanySetupService;
use App\Support\CurrentCompany;
use App\Support\Gstin;
use App\Support\IndianStates;
use App\Support\Permissions;
use App\Support\PlanAccess;
use Illuminate\Http\Request;
use Illuminate\Validation\ValidationException;
use Illuminate\Validation\Rule;

class CompanyController extends Controller
{
    private function rules(): array
    {
        return [
            'name' => 'required|string|max:150',
            'legal_name' => 'nullable|string|max:150',
            'gstin' => ['nullable', 'string', 'size:15', function ($attr, $value, $fail) {
                if ($value && ! Gstin::isValid($value)) {
                    $fail('This GSTIN does not look valid.');
                }
            }],
            'gst_type' => 'nullable|in:regular,composition,unregistered',
            'pan' => 'nullable|string|size:10',
            'state_code' => ['required', Rule::in(array_keys(IndianStates::STATES))],
            'address' => 'nullable|string|max:255',
            'city' => 'nullable|string|max:100',
            'pincode' => 'nullable|string|max:10',
            'phone' => 'nullable|string|max:20',
            'email' => 'nullable|email',
            'books_begin' => 'nullable|date',
            'settings' => 'nullable|array',
            'settings.logo' => ['nullable', 'string', 'max:400000', 'regex:/^data:image\/(png|jpeg|webp);base64,/'],
            'settings.signature' => ['nullable', 'string', 'max:200000', 'regex:/^data:image\/(png|jpeg|webp);base64,/'],
            'settings.invoice_theme' => 'nullable|in:navy,teal,maroon,royal,charcoal,green,orange,purple',
            'settings.invoice_layout' => 'nullable|in:modern,classic',
            'settings.udyam_no' => ['nullable', 'string', 'max:25', 'regex:/^UDYAM-[A-Z]{2}-\d{2}-\d{7}$/i'],
            'settings.udyam_type' => 'nullable|in:Micro,Small,Medium',
            'settings.udyam_activity' => 'nullable|in:Manufacturing,Services,Trading',
            'settings.invoice_terms' => 'nullable|string|max:3000',
            'settings.invoice_note' => 'nullable|string|max:500',
        ];
    }

    public function index(Request $request)
    {
        return $request->user()->companies()->get();
    }

    public function store(Request $request, CompanySetupService $setup)
    {
        abort_if($request->user()->partner()->exists(), 403, 'A partner login cannot keep books. Add the client from the partner portal.');
        $data = $request->validate($this->rules());
        $t = $request->user()->tenant;
        $limit = $t ? PlanAccess::plan($t)?->companies_limit : null;
        if ($limit && $t->companies()->count() >= $limit) {
            throw ValidationException::withMessages(['name' => "Your plan allows {$limit} companies. Upgrade the plan to add more."]);
        }

        return response()->json($setup->create($request->user(), $data), 201);
    }

    public function current(Request $request, CurrentCompany $current)
    {
        $role = $request->attributes->get('company_role');

        return ['company' => $current->require(), 'role' => $role, 'permissions' => Permissions::forRole($role)];
    }

    public function update(Request $request, CurrentCompany $current)
    {
        $this->ensureCan($request, 'company.edit');
        $rules = $this->rules();
        unset($rules['books_begin']);
        $company = $current->require();
        $data = $request->validate($rules, ['settings.udyam_no.regex' => 'Udyam number looks like UDYAM-MH-26-0012345.']);
        if ($request->has('settings')) {
            // validated() keeps only the settings keys that have a rule (logo, udyam…), so take the whole sent block;
            // and keep settings that this screen did not send
            $sent = $request->input('settings');
            $data['settings'] = array_merge($company->fresh()->settings ?? [], is_array($sent) ? $sent : []);
        }
        $company->update($data);

        return $company;
    }
}
