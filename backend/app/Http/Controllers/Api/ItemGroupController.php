<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\Item;
use App\Models\ItemGroup;
use App\Support\CurrentCompany;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

class ItemGroupController extends Controller
{
    public function index(Request $request)
    {
        $this->ensureCan($request, 'masters.view');

        return ItemGroup::orderBy('name')->get(['id', 'name', 'parent_id']);
    }

    public function store(Request $request)
    {
        $this->ensureCan($request, 'masters.create');
        $data = $request->validate([
            'name' => $this->nameRule(),
            'parent_id' => ['nullable', 'integer', $this->groupExists()],
        ], $this->messages());
        $group = ItemGroup::create($data);
        AuditLog::record('created', $group, null, $group->toArray());

        return response()->json($group, 201);
    }

    public function update(Request $request, ItemGroup $itemGroup)
    {
        $this->ensureCan($request, 'masters.edit');
        $data = $request->validate(['name' => $this->nameRule($itemGroup)], $this->messages());
        $old = $itemGroup->toArray();
        $itemGroup->update($data);
        AuditLog::record('updated', $itemGroup, $old, $itemGroup->toArray());

        return $itemGroup;
    }

    /** Items are never deleted with their group: they, and its sub-groups, move up to the group above (or to no group). */
    public function destroy(Request $request, ItemGroup $itemGroup)
    {
        $this->ensureCan($request, 'masters.delete');
        DB::transaction(function () use ($itemGroup) {
            Item::where('item_group_id', $itemGroup->id)->update(['item_group_id' => $itemGroup->parent_id]);
            ItemGroup::where('parent_id', $itemGroup->id)->update(['parent_id' => $itemGroup->parent_id]);
            AuditLog::record('deleted', $itemGroup, $itemGroup->toArray());
            $itemGroup->delete();
        });

        return response()->noContent();
    }

    /** Puts many items in a group at once (null = no group). */
    public function assign(Request $request)
    {
        $this->ensureCan($request, 'masters.edit');
        $data = $request->validate([
            'item_ids' => 'required|array|min:1|max:5000',
            'item_ids.*' => 'integer',
            'item_group_id' => ['present', 'nullable', 'integer', $this->groupExists()],
        ]);
        $moved = 0;
        foreach (array_chunk($data['item_ids'], 500) as $chunk) {
            $moved += Item::whereIn('id', $chunk)->update(['item_group_id' => $data['item_group_id']]);
        }

        return ['moved' => $moved];
    }

    private function nameRule(?ItemGroup $group = null): array
    {
        return ['required', 'string', 'max:100', Rule::unique('item_groups')->where('company_id', app(CurrentCompany::class)->id())->ignore($group?->id)];
    }

    private function groupExists()
    {
        return Rule::exists('item_groups', 'id')->where('company_id', app(CurrentCompany::class)->id());
    }

    private function messages(): array
    {
        return ['name.unique' => 'A group with this name already exists.'];
    }
}
