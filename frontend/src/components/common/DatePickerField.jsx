import DatePicker from "react-datepicker";
import "react-datepicker/dist/react-datepicker.css";
import { fromIsoDate, toIsoDate } from "../../utils/marketTime";

export default function DatePickerField({
  value,
  onChange,
  availableDates,
  maxDate = new Date(),
}) {
  const includeDates = availableDates?.length
    ? availableDates.map(fromIsoDate)
    : undefined;

  return (
    <div className="date-field">
      <label>Date</label>
      <DatePicker
        selected={fromIsoDate(value)}
        onChange={(d) => d && onChange(toIsoDate(d))}
        dateFormat="yyyy-MM-dd"
        maxDate={maxDate}
        includeDates={includeDates}
        placeholderText="Select date"
      />
    </div>
  );
}