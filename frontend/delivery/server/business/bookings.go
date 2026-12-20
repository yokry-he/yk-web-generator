package business

import (
	"slices"
	"strings"
	"time"
)

type bookingInput struct {
	Name string `json:"name"`
	Date string `json:"date"`
	Time string `json:"time"`
}

type booking struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	Date      string    `json:"date"`
	Time      string    `json:"time"`
	Status    string    `json:"status"`
	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
}

type slot struct {
	Date      string `json:"date"`
	Time      string `json:"time"`
	Capacity  int    `json:"capacity"`
	Remaining int    `json:"remaining"`
}

const (
	pending   = "pending"
	confirmed = "confirmed"
	completed = "completed"
	cancelled = "cancelled"
)

var shopZone = time.FixedZone("UTC+8", 8*60*60)

// 查询和提交使用同一营业日和容量规则，避免进程时区或跨午夜导致错订。
// 核销代表已经使用席位，只有取消才释放。历史记录不受新排班影响。
func (data snapshot) slots(now time.Time) []slot {
	date := now.In(shopZone).AddDate(0, 0, 1).Format(time.DateOnly)
	used := make(map[string]int)
	for _, record := range data.Bookings {
		b := record.Booking
		if b.Date == date && b.Status != cancelled {
			used[b.Time]++
		}
	}
	slots := []slot{
		{Time: "10:00", Capacity: 2}, {Time: "11:00", Capacity: 2},
		{Time: "13:00", Capacity: 2}, {Time: "14:00", Capacity: 1},
		{Time: "15:00", Capacity: 2}, {Time: "16:00", Capacity: 2},
	}
	for i := range slots {
		slots[i].Date = date
		slots[i].Remaining = max(0, slots[i].Capacity-used[slots[i].Time])
	}
	return slots
}

// 空身份不具备任何权限。只有通过店员会话校验的路由能显式授予店员权限。
type viewer struct {
	owner string
	staff bool
}

func (v viewer) canRead(record bookingRecord) bool {
	return v.staff || (v.owner != "" && v.owner == record.OwnerHash)
}

func (data snapshot) listBookings(v viewer) []booking {
	out := []booking{}
	for i := len(data.Bookings) - 1; i >= 0; i-- {
		record := data.Bookings[i]
		if v.canRead(record) {
			out = append(out, record.Booking)
		}
	}
	return out
}

func (db *store) reserve(owner, key string, input bookingInput) (booking, bool, *problem) {
	input.Name = strings.TrimSpace(input.Name)
	if !requiredText(input.Name, 24) {
		return booking{}, false, badRequest("invalid_name", "请填写 1 至 24 字的预约姓名。")
	}
	var result booking
	created, err := db.update(func(data *snapshot, now time.Time) (bool, *problem) {
		// 重试优先于营业日、暂停、余量等可变条件，包括成功后响应丢失的情况。
		for _, record := range data.Bookings {
			if record.OwnerHash == owner && record.KeyHash == key {
				b := record.Booking
				if b.Name != input.Name || b.Date != input.Date || b.Time != input.Time {
					return false, keyConflict()
				}
				result = b
				return false, nil
			}
		}
		for _, item := range data.slots(now) {
			if item.Date != input.Date || item.Time != input.Time {
				continue
			}
			if data.Paused {
				return false, conflict("paused", "门店已暂停接受新预约。")
			}
			if item.Remaining == 0 {
				return false, conflict("full", "该时段已约满，请选择其他时段。")
			}
			for _, record := range data.Bookings {
				b := record.Booking
				if record.OwnerHash == owner && b.Date == item.Date && b.Time == item.Time && b.Status != cancelled {
					return false, conflict("already_booked", "你已预约该时段。")
				}
			}
			result = booking{
				ID: randomID(), Name: input.Name, Date: item.Date, Time: item.Time,
				Status: pending, CreatedAt: now, UpdatedAt: now,
			}
			data.Bookings = append(slices.Clip(data.Bookings), bookingRecord{result, owner, key})
			return true, nil
		}
		return false, badRequest("invalid_slot", "该时段不可预约，请刷新后重新选择。")
	})
	return result, created, err
}

func (db *store) changeBooking(id string, v viewer, target string) (booking, *problem) {
	var result booking
	_, err := db.update(func(data *snapshot, now time.Time) (bool, *problem) {
		for i, record := range data.Bookings {
			b := record.Booking
			if b.ID != id || !v.canRead(record) {
				continue
			}
			if !v.staff && target != cancelled {
				return false, notFound()
			}
			if b.Status == target {
				result = b
				return false, nil
			}
			allowed := (b.Status == pending && (target == confirmed || target == cancelled)) ||
				(b.Status == confirmed && (target == completed || target == cancelled))
			if !allowed {
				return false, conflict("invalid_status", "预约状态已变化，请刷新后重试。")
			}
			b.Status = target
			if now.After(b.UpdatedAt) {
				b.UpdatedAt = now
			}
			data.Bookings = slices.Clone(data.Bookings)
			data.Bookings[i].Booking = b
			result = b
			return true, nil
		}
		return false, notFound()
	})
	return result, err
}
